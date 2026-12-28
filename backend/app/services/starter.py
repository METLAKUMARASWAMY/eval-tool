"""Code that every team got. The check for copies ignores it."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.models import Hackathon, Job, JobKind, JobState, PlagiarismCheck
from app.services import audit, problem


def state_of(db: Session, hackathon: Hackathon) -> tuple[str, str | None]:
    if not hackathon.starter_stored_name:
        return "NONE", None
    job = db.scalar(
        select(Job)
        .where(Job.hackathon_id == hackathon.id, Job.kind == JobKind.STARTER)
        .order_by(Job.id.desc())
        .limit(1)
    )
    state = JobState(job.state) if job else JobState.DONE
    words = {JobState.DONE: "READY", JobState.FAILED: "FAILED"}.get(state, "PROCESSING")
    return words, job.error if job and state == JobState.FAILED else None


def was_checked(db: Session, hackathon_id: UUID) -> bool:
    query = select(PlagiarismCheck.id).where(PlagiarismCheck.hackathon_id == hackathon_id)
    return db.scalar(query.limit(1)) is not None


def replace(
    db: Session,
    actor: audit.Actor,
    hackathon: Hackathon,
    name: str | None,
    stored: str | None,
    *,
    confirmed: bool,
) -> None:
    # The page may still show the time before the check, so the server has to ask.
    if not confirmed and was_checked(db, hackathon.id):
        raise AppError(
            409,
            "CONFIRM_COMPARE_AGAIN",
            "The projects were already compared. Confirm that they are compared again.",
        )
    before = hackathon.starter_file_name
    problem.set_starter(db, hackathon, name, stored)
    audit.record(
        db,
        actor,
        "STARTER_CODE_CHANGED",
        "hackathon",
        hackathon.id,
        hackathon_id=hackathon.id,
        before={"file": before},
        after={"file": name},
    )


def from_problem_zip(
    db: Session,
    actor: audit.Actor,
    user_id: UUID,
    hackathon: Hackathon,
    zip_id: UUID,
    confirmed: bool,
) -> None:
    source, code = problem.starter_of(db, user_id, zip_id)
    if hackathon.starter_stored_name != code.stored_name:
        replace(db, actor, hackathon, source.name, code.stored_name, confirmed=confirmed)
