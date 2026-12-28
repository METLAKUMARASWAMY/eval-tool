import re
import unicodedata
from collections.abc import Iterable
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import PlainTextResponse
from sqlalchemy import ColumnElement, case, func, or_, select, update
from sqlalchemy.orm import Session, undefer

from app.api.deps import (
    AdminHackathon,
    AdminUser,
    CurrentUser,
    Db,
    MemberHackathon,
    ReviewerHackathon,
    lock_hackathon,
)
from app.api.uploads import Upload, header_text, receive_zip
from app.core.config import get_settings
from app.core.errors import AppError, not_found
from app.models import (
    Hackathon,
    HackathonStatus,
    Job,
    JobKind,
    JobState,
    PackedFile,
    PlagiarismDecision,
    Role,
    Submission,
    SubmissionStatus,
    User,
)
from app.schemas.common import Page
from app.schemas.projects import (
    DecisionIn,
    DecisionOut,
    SubmissionDetail,
    SubmissionOut,
    SubmissionPublic,
)
from app.services import audit, calibration, evaluation, jobs
from app.services.gate import open_matches
from app.services.results import PUBLIC_STATUS, ShownStatus
from app.services.scores import final_scores
from app.services.status import move

router = APIRouter(prefix="/hackathons/{hackathon_id}/submissions", tags=["submissions"])


def team_key(name: str) -> str:
    """ "Team  Blue", "team blue" and "TEAM BLUE" are one team."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", name)).strip().casefold()


def one_per_team() -> ColumnElement[bool]:
    """The upload that counts, or the newest one while an Admin still has to choose."""
    other = Submission.__table__.alias("other")
    newest = (
        select(func.max(other.c.version))
        .where(
            other.c.hackathon_id == Submission.hackathon_id,
            other.c.team_key == Submission.team_key,
        )
        .correlate(Submission)
        .scalar_subquery()
    )
    return or_(
        Submission.is_kept.is_(True),
        Submission.is_kept.is_(None) & (Submission.version == newest),
    )


def with_jobs(db: Session, rows: Iterable[Submission]) -> list[SubmissionOut]:
    items = [SubmissionOut.model_validate(row) for row in rows]
    newest = (
        select(func.max(Job.id))
        .where(Job.submission_id.in_([item.id for item in items]))
        .group_by(Job.submission_id)
    )
    states = {job.submission_id: job for job in db.scalars(select(Job).where(Job.id.in_(newest)))}
    scores = final_scores(db, [item.id for item in items])
    for item in items:
        if item.id in scores:
            item.score = float(scores[item.id])
        if job := states.get(item.id):
            item.job_state, item.job_error = JobState(job.state), job.error
    return items


@router.get("")
def list_submissions(
    hackathon: MemberHackathon,
    identity: CurrentUser,
    db: Db,
    status: ShownStatus | None = None,
    search: Annotated[str, Query(max_length=120)] = "",
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 25,
) -> Page[SubmissionOut] | Page[SubmissionPublic]:
    viewer = identity.user.role == Role.VIEWER
    where = [Submission.hackathon_id == hackathon.id]
    if viewer:
        # One row per team. A held project looks the same as any other waiting project.
        shown = case(
            *((Submission.status == real, shown.value) for real, shown in PUBLIC_STATUS.items()),
            else_=Submission.status,
        )
        where.append(one_per_team())
        if status:
            where.append(shown == status)
    elif status:
        where.append(Submission.status == status)
    if key := team_key(search):
        where.append(Submission.team_key.contains(key, autoescape=True))
    total = db.scalar(select(func.count()).select_from(Submission).where(*where)) or 0
    rows = db.scalars(
        select(Submission)
        .where(*where)
        .order_by(Submission.team_key, Submission.version.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    if viewer:
        published = hackathon.status == HackathonStatus.PUBLISHED
        scores = final_scores(db, [r.id for r in rows]) if published else {}
        public = [_public(r, scores.get(r.id)) for r in rows]
        return Page(items=public, total=total, page=page, page_size=page_size)
    return Page(items=with_jobs(db, rows), total=total, page=page, page_size=page_size)


def _public(row: Submission, score: Decimal | None) -> SubmissionPublic:
    item = SubmissionPublic.model_validate(row)
    item.score = float(score) if score is not None else None
    item.status = PUBLIC_STATUS.get(SubmissionStatus(row.status), item.status)
    return item


def _accepts_uploads(hackathon: Hackathon, late: bool) -> None:
    if hackathon.status == HackathonStatus.OPEN or (
        hackathon.status == HackathonStatus.CLOSED and late
    ):
        return
    code, message = {
        HackathonStatus.DRAFT: ("NOT_OPEN", "Open the hackathon for uploads first."),
        HackathonStatus.CLOSED: (
            "CLOSED",
            "Submissions are closed. Confirm that you accept a late upload.",
        ),
    }.get(HackathonStatus(hackathon.status), ("PUBLISHED", "The results are published."))
    raise AppError(409, code, message)


@router.post("", status_code=201)
async def upload_submission(
    request: Request, hackathon: AdminHackathon, admin: AdminUser, db: Db, late: bool = False
) -> SubmissionOut:
    """One ZIP per request, so a bad file never affects the others."""
    team = header_text(request, "x-team-name", 120)
    _accepts_uploads(hackathon, late)
    async with receive_zip(request, db, admin.actor, admin.user.id, hackathon.id) as upload:
        return await upload.save(lambda: _save(db, hackathon, admin, team, upload, late))


def _save(
    db: Session, hackathon: Hackathon, admin: AdminUser, team: str, upload: Upload, late: bool
) -> SubmissionOut:
    lock_hackathon(db, hackathon)
    calibration.not_running(db, hackathon)
    _accepts_uploads(hackathon, late)
    key = team_key(team)
    same_team = (Submission.hackathon_id == hackathon.id, Submission.team_key == key)
    earlier = db.scalars(select(Submission).where(*same_team).order_by(Submission.version)).all()
    if any(s.status == SubmissionStatus.DISQUALIFIED for s in earlier):
        raise AppError(409, "DISQUALIFIED", "This team was disqualified in this hackathon.")
    # Several uploads by one team are not plagiarism. The Admin chooses one.
    db.execute(update(Submission).where(*same_team).values(is_kept=None))
    submission = Submission(
        hackathon_id=hackathon.id,
        team_name=earlier[0].team_name if earlier else team,
        team_key=key,
        version=earlier[-1].version + 1 if earlier else 1,
        is_kept=None if earlier else True,
        status=SubmissionStatus.UPLOADED,
        flags=[],
        file_name=upload.name,
        size_bytes=upload.size,
        zip_sha256=upload.sha256,
        stored_name=upload.stored_name,
        is_late=hackathon.status == HackathonStatus.CLOSED,
        uploaded_by=admin.user.id,
    )
    db.add(submission)
    db.flush()
    jobs.add(db, JobKind.PACK, hackathon.id, submission.id)
    audit.record(
        db,
        admin.actor,
        "PROJECT_UPLOADED",
        "submission",
        submission.id,
        hackathon_id=hackathon.id,
        after={
            "team": submission.team_name,
            "version": submission.version,
            "file": upload.name,
            "sha256": upload.sha256,
            "late": submission.is_late,
        },
    )
    db.commit()
    db.refresh(submission)
    return with_jobs(db, [submission])[0]


def _find(db: Session, hackathon: Hackathon, submission_id: UUID) -> Submission:
    submission = db.scalar(
        select(Submission).where(
            Submission.id == submission_id, Submission.hackathon_id == hackathon.id
        )
    )
    if submission is None:
        raise not_found("project")
    return submission


def _read(submission_id: UUID, hackathon: ReviewerHackathon, db: Db) -> Submission:
    return _find(db, hackathon, submission_id)


ReadSubmission = Annotated[Submission, Depends(_read)]


def decisions_for(db: Session, submission_id: UUID) -> list[DecisionOut]:
    rows = db.execute(
        select(PlagiarismDecision, User.name)
        .join(User, User.id == PlagiarismDecision.decided_by)
        .where(PlagiarismDecision.submission_id == submission_id)
        .order_by(PlagiarismDecision.decided_at)
    )
    return [
        DecisionOut(
            decision=row.decision, reason=row.reason, decided_by=name, decided_at=row.decided_at
        )
        for row, name in rows
    ]


@router.get("/{submission_id}")
def get_submission(submission: ReadSubmission, identity: CurrentUser, db: Db) -> SubmissionDetail:
    packed = db.get(PackedFile, submission.id, options=[undefer(PackedFile.details)])
    versions = db.scalars(
        select(Submission)
        .where(
            Submission.hackathon_id == submission.hackathon_id,
            Submission.team_key == submission.team_key,
        )
        .order_by(Submission.version.desc())
    ).all()
    items = with_jobs(db, versions)
    own = next(item for item in items if item.id == submission.id)
    return SubmissionDetail(
        **own.model_dump(),
        zip_sha256=submission.zip_sha256,
        text_sha256=packed.text_sha256 if packed else None,
        tokens=max(packed.tokens_a, packed.tokens_b) if packed else None,
        token_limit=get_settings().packed_token_limit,
        details=packed.details if packed else None,
        versions=items,
        # Reasons can name the other team, so only an Admin gets them.
        decisions=decisions_for(db, submission.id) if identity.user.role == Role.ADMIN else [],
        files_deleted_at=db.scalar(
            select(Hackathon.files_deleted_at).where(Hackathon.id == submission.hackathon_id)
        ),
    )


@router.get("/{submission_id}/packed", response_class=PlainTextResponse)
def get_packed_text(submission: ReadSubmission, db: Db) -> PlainTextResponse:
    """Exactly the text a judge would get. Always plain text, never shown as a web page."""
    text = db.scalar(select(PackedFile.text).where(PackedFile.submission_id == submission.id))
    if text is None:
        raise not_found("packed project")
    return PlainTextResponse(text)


@router.post("/{submission_id}/keep")
def keep_version(
    submission_id: UUID, hackathon: AdminHackathon, admin: AdminUser, db: Db
) -> SubmissionOut:
    lock_hackathon(db, hackathon)
    calibration.not_running(db, hackathon)
    chosen = _find(db, hackathon, submission_id)
    if hackathon.status == HackathonStatus.PUBLISHED:
        raise AppError(409, "PUBLISHED", "The results are published, so nothing can change.")
    versions = db.scalars(
        select(Submission)
        .where(Submission.hackathon_id == hackathon.id, Submission.team_key == chosen.team_key)
        .with_for_update()
    ).all()
    if any(v.status == SubmissionStatus.DISQUALIFIED for v in versions):
        raise AppError(409, "DISQUALIFIED", "This team was disqualified in this hackathon.")
    if any(v.status == SubmissionStatus.ON_HOLD for v in versions if v is not chosen):
        raise AppError(
            409,
            "ON_HOLD",
            "Another version of this team is on hold. Decide on the Plagiarism page first.",
        )
    before = next((v.version for v in versions if v.is_kept), None)
    if before != chosen.version:
        for version in versions:
            version.is_kept = False
        db.flush()  # Only one version per team may be the kept one at any moment.
        chosen.is_kept = True
        audit.record(
            db,
            admin.actor,
            "VERSION_CHOSEN",
            "submission",
            chosen.id,
            hackathon_id=hackathon.id,
            before={"version": before},
            after={"team": chosen.team_name, "version": chosen.version},
        )
        if not jobs.queue_check_if_ready(db, hackathon.id):
            evaluation.queue(db, hackathon)
    db.commit()
    return with_jobs(db, [chosen])[0]


@router.post("/{submission_id}/decision")
def decide(
    submission_id: UUID, body: DecisionIn, hackathon: AdminHackathon, admin: AdminUser, db: Db
) -> SubmissionOut:
    """Clear or disqualify one team. The other team is not changed."""
    lock_hackathon(db, hackathon)
    calibration.not_running(db, hackathon)
    submission = _find(db, hackathon, submission_id)
    if submission.status != SubmissionStatus.ON_HOLD:
        raise AppError(409, "NOT_ON_HOLD", "This project is not on hold.")
    matches = {m.id for m in open_matches(db, submission.id)}
    if matches != set(body.match_ids):
        raise AppError(
            409, "NEW_MATCHES", "The matches changed. Reload the page and look at them again."
        )
    db.add(
        PlagiarismDecision(
            submission_id=submission.id,
            decision=body.decision,
            reason=body.reason,
            match_ids=sorted(matches),
            decided_by=admin.user.id,
        )
    )
    cleared = body.decision == "CLEAR"
    move(submission, SubmissionStatus.QUEUED if cleared else SubmissionStatus.DISQUALIFIED)
    audit.record(
        db,
        admin.actor,
        "PLAGIARISM_CLEARED" if cleared else "PROJECT_DISQUALIFIED",
        "submission",
        submission.id,
        hackathon_id=hackathon.id,
        before={"status": SubmissionStatus.ON_HOLD},
        after={"status": submission.status, "matches": [str(m) for m in sorted(matches)]},
        reason=body.reason,
    )
    db.flush()
    evaluation.queue(db, hackathon)  # A cleared project goes on if the others already did.
    db.commit()
    return with_jobs(db, [submission])[0]
