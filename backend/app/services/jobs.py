"""The queue: a table of jobs, done one at a time in order. No message broker.

Each stage of a project is a job. A project whose evaluation has begun is finished, round 2 included,
before the next one begins. So results appear one by one and not all at the end.
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import ColumnElement, and_, case, func, or_, select, update
from sqlalchemy.orm import Session

from app.models import (
    Hackathon,
    HackathonStatus,
    Job,
    JobEvent,
    JobKind,
    JobState,
    PlagiarismCheck,
    QueueState,
    Submission,
    SubmissionStatus,
)

_BEGUN = or_(Job.kind == JobKind.VERIFY, and_(Job.kind == JobKind.EVALUATE, Job.round == 2))
INTERRUPTED = "The worker stopped while working on this."


def note(db: Session, job: Job, event: str, detail: str | None = None) -> None:
    db.add(JobEvent(job_id=job.id, event=event, detail=detail))


def add(db: Session, kind: JobKind, hackathon_id: UUID, submission_id: UUID | None = None) -> Job:
    job = Job(kind=kind, hackathon_id=hackathon_id, submission_id=submission_id)
    db.add(job)
    db.flush()
    note(db, job, "QUEUED")
    return job


def claim(db: Session) -> Job | None:
    """Take the oldest waiting job, begun projects first, unless the queue is paused. The caller commits."""
    if db.scalar(select(QueueState.paused)):
        return None
    job = db.scalar(
        select(Job)
        .where(
            Job.state == JobState.QUEUED,
            Job.run_after <= func.now(),
            or_(
                Job.kind != JobKind.EVALUATE,
                Job.hackathon_id.not_in(
                    select(Hackathon.id).where(Hackathon.evaluation_paused.is_not(None))
                ),
            ),
        )
        .order_by(case((_BEGUN, 0), else_=1), Job.id)
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    if job:
        job.state, job.started_at, job.finished_at = JobState.RUNNING, datetime.now(UTC), None
        job.attempts, job.error = job.attempts + 1, None
        note(db, job, "STARTED", f"Attempt {job.attempts}")
    return job


def finish(db: Session, job: Job, detail: str | None = None) -> None:
    job.state, job.finished_at, job.error = JobState.DONE, datetime.now(UTC), None
    note(db, job, "FINISHED", detail)


def fail(db: Session, job: Job, message: str, limit: int) -> None:
    """Try again after 2, 4, 8 ... seconds. After the last attempt, show it to the Admin."""
    job.error, job.finished_at = message, datetime.now(UTC)
    if job.attempts < limit:
        job.state = JobState.QUEUED
        job.run_after = datetime.now(UTC) + timedelta(seconds=2**job.attempts)
        note(db, job, "WILL_RETRY", message)
    else:
        job.state = JobState.FAILED
        note(db, job, "FAILED", message)


def recover(db: Session, limit: int) -> int:
    """At start, a running job can only be left over from a worker that stopped."""
    stuck = db.scalars(select(Job).where(Job.state == JobState.RUNNING).with_for_update()).all()
    for job in stuck:
        fail(db, job, INTERRUPTED, limit)
        if job.state == JobState.QUEUED:
            job.run_after = datetime.now(UTC)
    return len(stuck)


def heartbeat(db: Session) -> None:
    db.execute(update(QueueState).values(worker_seen_at=func.now()))


def unfinished(db: Session, hackathon_id: UUID, kind: JobKind) -> bool:
    """Is the newest job of this kind still waiting, running or failed?"""
    newest = db.scalar(
        select(Job.state)
        .where(Job.hackathon_id == hackathon_id, Job.kind == kind)
        .order_by(Job.id.desc())
        .limit(1)
    )
    return newest is not None and newest != JobState.DONE


def starter_changed(db: Session, hackathon: Hackathon) -> bool:
    """Were the projects compared with other starter code than there is now?"""
    last = db.scalar(
        select(PlagiarismCheck)
        .where(PlagiarismCheck.hackathon_id == hackathon.id)
        .order_by(PlagiarismCheck.finished_at.desc())
        .limit(1)
    )
    return last is not None and last.starter_stored_name != hackathon.starter_stored_name


def queue_check_if_ready(db: Session, hackathon_id: UUID) -> bool:
    """Queue the duplicate and plagiarism check once every project is ready for it."""
    hackathon = db.scalar(select(Hackathon).where(Hackathon.id == hackathon_id).with_for_update())
    if hackathon is None or hackathon.status != HackathonStatus.CLOSED:
        return False

    def any_project(*where: ColumnElement[bool]) -> bool:
        query = select(Submission.id).where(Submission.hackathon_id == hackathon_id, *where)
        return db.scalar(query.limit(1)) is not None

    kept = Submission.is_kept.is_(True)
    check_waiting = db.scalar(
        select(Job.id).where(
            Job.hackathon_id == hackathon_id,
            Job.kind == JobKind.CHECK,
            Job.state == JobState.QUEUED,
        )
    )
    if (
        check_waiting
        or any_project(Submission.is_kept.is_(None))
        or any_project(kept, Submission.status == SubmissionStatus.UPLOADED)
        or unfinished(db, hackathon_id, JobKind.STARTER)
        or not (
            any_project(kept, Submission.status == SubmissionStatus.PACKED)
            or starter_changed(db, hackathon)
        )
    ):
        return False
    add(db, JobKind.CHECK, hackathon_id)
    return True
