"""Code that every team got. The check for copies ignores it."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Hackathon, Job, JobKind, JobState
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


def replace(
    db: Session, actor: audit.Actor, hackathon: Hackathon, name: str | None, stored: str | None
) -> None:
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
    db: Session, actor: audit.Actor, user_id: UUID, hackathon: Hackathon, zip_id: UUID
) -> None:
    source, code = problem.starter_of(db, user_id, zip_id)
    if hackathon.starter_stored_name != code.stored_name:
        replace(db, actor, hackathon, source.name, code.stored_name)
