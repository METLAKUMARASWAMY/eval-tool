import re
import threading
import unicodedata
from enum import StrEnum
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, Query, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import (
    AdminHackathon,
    AdminUser,
    CurrentUser,
    Db,
    ReviewerHackathon,
    lock_hackathon,
)
from app.api.submissions import ReadSubmission
from app.core.config import get_settings
from app.core.errors import AppError, not_found
from app.models import (
    Hackathon,
    HackathonStatus,
    ManualReview,
    ReviewReport,
    Rubric,
    Submission,
    SubmissionStatus,
    Superseded,
    User,
)
from app.reports import build, facts
from app.reports.blocks import Report
from app.reports.pdf import to_pdf
from app.reports.text import to_text
from app.schemas.common import Page
from app.schemas.results import CriterionName
from app.schemas.reviews import (
    PublishIn,
    PublishOut,
    QueueItem,
    ReviewIn,
    ReviewItemOut,
    ReviewOut,
    ReviewsOut,
)
from app.services import audit, publishing, reviews

router = APIRouter(prefix="/hackathons/{hackathon_id}", tags=["reviews"])
# Drawing a PDF with rare letters needs up to 100 MB for a second, so only one at a time.
_drawing = threading.Lock()


class QueuePart(StrEnum):
    WAITING = "WAITING"
    DONE = "DONE"


@router.get("/reviews")
def list_reviews(
    hackathon: ReviewerHackathon,
    db: Db,
    part: QueuePart = QueuePart.WAITING,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 25,
) -> Page[QueueItem]:
    where = [Submission.hackathon_id == hackathon.id, Submission.is_kept.is_(True)]
    if part == QueuePart.WAITING:
        where.append(Submission.status == SubmissionStatus.NEEDS_REVIEW)
    else:
        where.append(
            Submission.id.in_(
                select(ManualReview.submission_id).where(ManualReview.superseded_at.is_(None))
            )
        )
    rows = db.scalars(
        select(Submission)
        .where(*where)
        .order_by(Submission.team_key, Submission.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    items = []
    for row in rows:
        rounds = facts.current_rounds(db, row.id)
        review = reviews.current_review(db, row.id)
        items.append(
            QueueItem(
                id=row.id,
                team_name=row.team_name,
                status=SubmissionStatus(row.status),
                reasons=facts.reason_codes(row, rounds),
                total_a=rounds[-1].total_a if rounds else None,
                total_b=rounds[-1].total_b if rounds else None,
                final_score=review.final_score if review else None,
                reviewer=db.get_one(User, review.reviewer_id).name if review else None,
                reviewed_at=review.created_at if review else None,
            )
        )
    total = db.scalar(select(func.count()).select_from(Submission).where(*where)) or 0
    return Page(items=items, total=total, page=page, page_size=page_size)


def _all(db: Session, hackathon: Hackathon, submission: Submission) -> ReviewsOut:
    rubric = reviews.rubric_for(db, submission)
    rows = db.execute(
        select(ManualReview, User.name, Rubric.version)
        .join(User, User.id == ManualReview.reviewer_id)
        .join(Rubric, Rubric.id == ManualReview.rubric_id)
        .where(ManualReview.submission_id == submission.id)
        .order_by(ManualReview.version.desc())
    )
    return ReviewsOut(
        blocked=reviews.why_not(hackathon, submission, rubric),
        reasons=facts.reason_codes(submission, facts.current_rounds(db, submission.id)),
        rubric_version=rubric.version if rubric else None,
        criteria=[CriterionName.model_validate(c) for c in rubric.criteria] if rubric else [],
        reviews=[
            ReviewOut(
                version=row.version,
                reviewer=name,
                rubric_version=version,
                started_from=row.started_from,
                final_score=row.final_score,
                justification=row.justification,
                created_at=row.created_at,
                superseded_at=row.superseded_at,
                superseded_why=row.superseded_why,
                items=[ReviewItemOut.model_validate(i) for i in row.items],
            )
            for row, name, version in rows
        ],
    )


@router.get("/submissions/{submission_id}/reviews")
def get_reviews(hackathon: ReviewerHackathon, submission: ReadSubmission, db: Db) -> ReviewsOut:
    return _all(db, hackathon, submission)


@router.post("/submissions/{submission_id}/reviews", status_code=201)
def submit_review(
    body: ReviewIn,
    hackathon: ReviewerHackathon,
    submission: ReadSubmission,
    identity: CurrentUser,
    db: Db,
) -> ReviewsOut:
    lock_hackathon(db, hackathon)
    db.refresh(submission, with_for_update=True)
    review, old = reviews.submit(db, hackathon, submission, identity.user.id, body)
    audit.record(
        db,
        identity.actor,
        "REVIEW_CHANGED" if old else "REVIEW_SUBMITTED",
        "submission",
        submission.id,
        hackathon_id=hackathon.id,
        before={"version": old.version, "final_score": str(old.final_score)} if old else None,
        after={
            "version": review.version,
            "started_from": review.started_from,
            "final_score": str(review.final_score),
            "marks_with_reason": sum(item.reason is not None for item in review.items),
        },
        reason=review.justification,
    )
    db.commit()
    return _all(db, hackathon, submission)


def _is_published(submission: Submission) -> bool:
    return submission.status == SubmissionStatus.PUBLISHED


def _find(
    db: Session, submission: Submission, version: int | None
) -> tuple[facts.ReportFacts, ManualReview | None]:
    """The facts of one saved report, or of the automatic score."""
    if version is None:
        review = reviews.current_review(db, submission.id)
    else:
        review = db.scalar(
            select(ManualReview).where(
                ManualReview.submission_id == submission.id, ManualReview.version == version
            )
        )
        if review is None:
            raise not_found("report")
    if review:
        content = db.scalar(select(ReviewReport.content).where(ReviewReport.review_id == review.id))
        return facts.ReportFacts.model_validate(content), review
    try:
        return facts.of_automatic(db, submission), None
    except LookupError:
        raise AppError(
            404, "NO_REPORT", "There is no report, because this project has no final score yet."
        ) from None


def _full(db: Session, submission: Submission, version: int | None) -> Report:
    found, review = _find(db, submission, version)
    why = review.superseded_why if review else None
    if why == Superseded.CHANGED:
        return build.full(
            found, "Replaced by a newer review",
            "This report was replaced by a newer version. Its marks no longer count.",
        )  # fmt: skip
    if why == Superseded.WITHDRAWN:
        return build.full(
            found, "Superseded",
            "Superseded. This project was marked again after this review, so these marks no "
            "longer count.",
        )  # fmt: skip
    status = "Manually finalised" if review else "Auto-finalised"
    return build.full(found, f"{status}, published" if _is_published(submission) else status)


class Format(StrEnum):
    TXT = "txt"
    PDF = "pdf"


def _file(report: Report, kind: Format, name: str) -> Response:
    if kind == Format.PDF:
        with _drawing:
            data = to_pdf(report, get_settings().font_dir)
    else:
        data = to_text(report).encode()
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    safe = re.sub(r"[^A-Za-z0-9]+", "-", plain).strip("-")[:60] or "report"
    whole = quote(re.sub(r'[\x00-\x1f\x7f/\\:*?"<>|]+', "-", name)[:100], safe="")
    return Response(
        data,
        media_type="application/pdf" if kind == Format.PDF else "text/plain; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{safe}.{kind}"; '
            f"filename*=UTF-8''{whole}.{kind}"
        },
    )


def _record_download(
    db: Session, identity: CurrentUser, submission: Submission, after: dict[str, object]
) -> None:
    audit.record(
        db,
        identity.actor,
        "REPORT_DOWNLOADED",
        "submission",
        submission.id,
        hackathon_id=submission.hackathon_id,
        after=after,
    )
    db.commit()


Version = Annotated[int | None, Query(ge=1, le=100_000)]


@router.get("/submissions/{submission_id}/report")
def get_report(submission: ReadSubmission, db: Db, version: Version = None) -> Report:
    """The full report on the screen. Not for Viewers."""
    return _full(db, submission, version)


@router.get("/submissions/{submission_id}/report/{kind}", response_class=Response)
def download_report(
    kind: Format, submission: ReadSubmission, identity: CurrentUser, db: Db, version: Version = None
) -> Response:
    reply = _file(_full(db, submission, version), kind, f"Report {submission.team_name}")
    _record_download(db, identity, submission, {"format": kind, "version": version, "for": "full"})
    return reply


def _for_team(db: Session, submission: Submission) -> Report:
    found, _ = _find(db, submission, None)
    return build.for_team(found, _is_published(submission))


@router.get("/submissions/{submission_id}/team-report")
def get_team_report(_: AdminHackathon, submission: ReadSubmission, db: Db) -> Report:
    """What the team may read. Before publishing it says that it is only a preview."""
    return _for_team(db, submission)


@router.get("/submissions/{submission_id}/team-report/{kind}", response_class=Response)
def download_team_report(
    kind: Format, _: AdminHackathon, admin: AdminUser, submission: ReadSubmission, db: Db
) -> Response:
    reply = _file(_for_team(db, submission), kind, f"Results {submission.team_name}")
    _record_download(db, admin, submission, {"format": kind, "for": "team"})
    return reply


def _publish_state(db: Session, hackathon: Hackathon) -> PublishOut:
    published = hackathon.status == HackathonStatus.PUBLISHED
    statuses = db.execute(
        select(Submission.status, func.count())
        .where(Submission.hackathon_id == hackathon.id, Submission.is_kept.is_(True))
        .group_by(Submission.status)
    )
    counts: dict[str, int] = {row[0]: row[1] for row in statuses}
    ready = (SubmissionStatus.PUBLISHED,) if published else publishing.FINISHED
    return PublishOut(
        published_at=hackathon.published_at,
        keep_files_days=publishing.KEEP_FILES_DAYS,
        files_deleted_at=hackathon.files_deleted_at,
        blockers=[] if published else publishing.blockers(db, hackathon),
        projects=sum(counts.get(s, 0) for s in ready),
        disqualified=counts.get(SubmissionStatus.DISQUALIFIED, 0),
        test_mode=publishing.used_test_mode(db, hackathon),
    )


@router.get("/publish")
def get_publish_state(hackathon: AdminHackathon, db: Db) -> PublishOut:
    return _publish_state(db, hackathon)


@router.post("/publish")
def publish_results(
    body: PublishIn, hackathon: AdminHackathon, admin: AdminUser, db: Db
) -> PublishOut:
    lock_hackathon(db, hackathon)
    before = hackathon.status
    count = publishing.publish(db, hackathon, body.projects)
    audit.record(
        db,
        admin.actor,
        "RESULTS_PUBLISHED",
        "hackathon",
        hackathon.id,
        hackathon_id=hackathon.id,
        before={"status": before},
        after={"status": hackathon.status, "projects": count},
    )
    db.commit()
    return _publish_state(db, hackathon)
