from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query, Request
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.api.deps import (
    AdminHackathon,
    AdminUser,
    CurrentUser,
    Db,
    MemberHackathon,
    lock_hackathon,
)
from app.api.uploads import Upload, receive_zip
from app.core.errors import AppError, not_found
from app.models import (
    Hackathon,
    HackathonMember,
    HackathonStatus,
    Job,
    JobKind,
    JobState,
    PlagiarismCheck,
    Role,
    Submission,
    User,
)
from app.schemas.access import HackathonDetail, HackathonOut
from app.schemas.common import Page
from app.schemas.projects import HackathonCreate, HackathonSetup, HackathonUpdate, MemberOut
from app.services import audit, jobs

router = APIRouter(prefix="/hackathons", tags=["hackathons"])


@router.get("")
def list_hackathons(
    identity: CurrentUser,
    db: Db,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 25,
    calibration: bool = False,
) -> Page[HackathonOut]:
    # Calibration sets have no members, so only an Admin ever finds one.
    query = select(Hackathon).where(Hackathon.is_calibration.is_(calibration))
    if identity.user.role != Role.ADMIN:
        query = query.join(HackathonMember).where(HackathonMember.user_id == identity.user.id)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = db.scalars(
        query.order_by(Hackathon.created_at.desc(), Hackathon.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    return Page(
        items=[HackathonOut.model_validate(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


def _free_name(db: Session, name: str, own_id: UUID | None = None) -> None:
    taken = select(Hackathon.id).where(func.lower(Hackathon.name) == name.lower())
    if own_id:
        taken = taken.where(Hackathon.id != own_id)
    if db.scalar(taken.limit(1)):
        raise AppError(409, "NAME_IN_USE", "Another hackathon already has this name.")


@router.post("", status_code=201)
def create_hackathon(body: HackathonCreate, admin: AdminUser, db: Db) -> HackathonOut:
    _free_name(db, body.name)
    hackathon = Hackathon(
        name=body.name,
        problem_statement=body.problem_statement,
        is_calibration=body.is_calibration,
        created_by=admin.user.id,
    )
    db.add(hackathon)
    db.flush()
    audit.record(
        db,
        admin.actor,
        "HACKATHON_CREATED",
        "hackathon",
        hackathon.id,
        hackathon_id=hackathon.id,
        after=body.model_dump(),
    )
    db.commit()
    db.refresh(hackathon)
    return HackathonOut.model_validate(hackathon)


@router.get("/{hackathon_id}")
def get_hackathon(hackathon: MemberHackathon) -> HackathonDetail:
    return HackathonDetail.model_validate(hackathon)


def _was_checked(db: Session, hackathon_id: UUID) -> bool:
    query = select(PlagiarismCheck.id).where(PlagiarismCheck.hackathon_id == hackathon_id)
    return db.scalar(query.limit(1)) is not None


def _setup(db: Session, hackathon: Hackathon) -> HackathonSetup:
    result = HackathonSetup.model_validate(hackathon)
    result.checked = _was_checked(db, hackathon.id)
    if hackathon.starter_stored_name:
        job = db.scalar(
            select(Job)
            .where(Job.hackathon_id == hackathon.id, Job.kind == JobKind.STARTER)
            .order_by(Job.id.desc())
            .limit(1)
        )
        state = job.state if job else JobState.DONE
        result.starter_state = {JobState.DONE: "READY", JobState.FAILED: "FAILED"}.get(
            JobState(state), "PROCESSING"
        )
        result.starter_problem = job.error if job and state == JobState.FAILED else None
    return result


@router.get("/{hackathon_id}/setup")
def get_setup(hackathon: AdminHackathon, db: Db) -> HackathonSetup:
    return _setup(db, hackathon)


def _not_published(hackathon: Hackathon) -> None:
    if hackathon.status == HackathonStatus.PUBLISHED:
        raise AppError(409, "PUBLISHED", "The results are published, so nothing can change.")


def _before_check(db: Session, hackathon: Hackathon) -> None:
    """All projects must be compared by the same rules."""
    if _was_checked(db, hackathon.id):
        raise AppError(
            409,
            "ALREADY_CHECKED",
            "Projects were already checked for copies, so the similarity limit and the starter "
            "code cannot change.",
        )


@router.patch("/{hackathon_id}")
def update_hackathon(
    body: HackathonUpdate, hackathon: AdminHackathon, admin: AdminUser, db: Db
) -> HackathonSetup:
    lock_hackathon(db, hackathon)
    _not_published(hackathon)
    before: dict[str, object] = {}
    after: dict[str, object] = {}
    for field in ("name", "problem_statement", "similarity_threshold"):
        new = getattr(body, field)
        if new is not None and new != getattr(hackathon, field):
            before[field], after[field] = getattr(hackathon, field), new
    if "name" in after:
        _free_name(db, str(after["name"]), hackathon.id)
    if "similarity_threshold" in after:
        _before_check(db, hackathon)
    for field, new in after.items():
        setattr(hackathon, field, new)
    if after:
        audit.record(
            db,
            admin.actor,
            "HACKATHON_UPDATED",
            "hackathon",
            hackathon.id,
            hackathon_id=hackathon.id,
            before=before,
            after=after,
        )
    db.commit()
    return _setup(db, hackathon)


def _change_status(
    db: Session, admin: AdminUser, hackathon: Hackathon, old: HackathonStatus, new: HackathonStatus
) -> None:
    if hackathon.status != old:
        raise AppError(
            409, "WRONG_STATUS", f"This works only while the hackathon is {old.lower()}."
        )
    hackathon.status = new
    audit.record(
        db,
        admin.actor,
        f"HACKATHON_{new}",
        "hackathon",
        hackathon.id,
        hackathon_id=hackathon.id,
        before={"status": old},
        after={"status": new},
    )


@router.post("/{hackathon_id}/open")
def open_submissions(hackathon: AdminHackathon, admin: AdminUser, db: Db) -> HackathonSetup:
    lock_hackathon(db, hackathon)
    _change_status(db, admin, hackathon, HackathonStatus.DRAFT, HackathonStatus.OPEN)
    db.commit()
    return _setup(db, hackathon)


@router.post("/{hackathon_id}/close")
def close_submissions(hackathon: AdminHackathon, admin: AdminUser, db: Db) -> HackathonSetup:
    """Projects are compared only now, so no copy can arrive after an original was marked."""
    lock_hackathon(db, hackathon)
    if not db.scalar(select(Submission.id).where(Submission.hackathon_id == hackathon.id).limit(1)):
        raise AppError(409, "NO_PROJECTS", "Upload at least one project before you close.")
    _change_status(db, admin, hackathon, HackathonStatus.OPEN, HackathonStatus.CLOSED)
    hackathon.closed_at = db.scalar(select(func.now()))
    db.flush()
    jobs.queue_check_if_ready(db, hackathon.id)
    db.commit()
    return _setup(db, hackathon)


@router.put("/{hackathon_id}/starter")
async def replace_starter(
    request: Request, hackathon: AdminHackathon, admin: AdminUser, db: Db
) -> HackathonSetup:
    async with receive_zip(request, db, admin.actor, admin.user.id, hackathon.id) as upload:
        return await upload.save(lambda: _save_starter(db, hackathon, admin, upload))


def _save_starter(
    db: Session, hackathon: Hackathon, admin: AdminUser, upload: Upload
) -> HackathonSetup:
    lock_hackathon(db, hackathon)
    _not_published(hackathon)
    _before_check(db, hackathon)
    before = hackathon.starter_file_name
    hackathon.starter_file_name = upload.name
    hackathon.starter_stored_name = upload.stored_name
    hackathon.starter_fingerprints = None
    jobs.add(db, JobKind.STARTER, hackathon.id)
    _record_starter(db, hackathon, admin, before)
    db.commit()
    return _setup(db, hackathon)


def _record_starter(
    db: Session, hackathon: Hackathon, admin: AdminUser, before: str | None
) -> None:
    audit.record(
        db,
        admin.actor,
        "STARTER_CODE_CHANGED",
        "hackathon",
        hackathon.id,
        hackathon_id=hackathon.id,
        before={"file": before},
        after={"file": hackathon.starter_file_name},
    )


@router.delete("/{hackathon_id}/starter")
def remove_starter(hackathon: AdminHackathon, admin: AdminUser, db: Db) -> HackathonSetup:
    lock_hackathon(db, hackathon)
    _not_published(hackathon)
    _before_check(db, hackathon)
    before = hackathon.starter_file_name
    if before is None:
        raise not_found("starter code")
    hackathon.starter_file_name = hackathon.starter_stored_name = None
    hackathon.starter_fingerprints = None
    # A quick job that finds nothing to read. It replaces a failed one.
    jobs.add(db, JobKind.STARTER, hackathon.id)
    _record_starter(db, hackathon, admin, before)
    db.commit()
    return _setup(db, hackathon)


@router.get("/{hackathon_id}/members")
def list_members(hackathon: AdminHackathon, db: Db) -> list[MemberOut]:
    rows = db.scalars(
        select(User)
        .join(HackathonMember, HackathonMember.user_id == User.id)
        .where(HackathonMember.hackathon_id == hackathon.id)
        .order_by(User.name, User.id)
    )
    return [MemberOut.model_validate(row) for row in rows]


@router.put("/{hackathon_id}/members/{user_id}", status_code=204)
def add_member(user_id: UUID, hackathon: AdminHackathon, admin: AdminUser, db: Db) -> None:
    if hackathon.is_calibration:
        raise AppError(409, "CALIBRATION", "Only Admins can open a calibration set.")
    user = db.get(User, user_id)
    if user is None:
        raise not_found("user")
    if user.role == Role.ADMIN:
        raise AppError(409, "ADMIN_HAS_ACCESS", "Admins already have access to every hackathon.")
    added = db.execute(
        insert(HackathonMember)
        .values(hackathon_id=hackathon.id, user_id=user.id)
        .on_conflict_do_nothing()
        .returning(HackathonMember.user_id)
    ).first()
    if added:
        _record_member(db, admin, hackathon, user.id, "MEMBER_ADDED")
    db.commit()


@router.delete("/{hackathon_id}/members/{user_id}", status_code=204)
def remove_member(user_id: UUID, hackathon: AdminHackathon, admin: AdminUser, db: Db) -> None:
    removed = db.execute(
        delete(HackathonMember)
        .where(HackathonMember.hackathon_id == hackathon.id, HackathonMember.user_id == user_id)
        .returning(HackathonMember.user_id)
    ).first()
    if removed is None:
        raise not_found("member")
    _record_member(db, admin, hackathon, user_id, "MEMBER_REMOVED")
    db.commit()


def _record_member(
    db: Session, admin: AdminUser, hackathon: Hackathon, user_id: UUID, action: str
) -> None:
    audit.record(db, admin.actor, action, "user", user_id, hackathon_id=hackathon.id)
