from datetime import UTC, datetime, timedelta

from fastapi import APIRouter
from sqlalchemy import case, func, select

from app.api.deps import AdminHackathon, AdminUser, Db
from app.core.errors import AppError, not_found
from app.models import Job, JobState, QueueState, Submission
from app.schemas.projects import JobOut, QueueOut
from app.services import audit, gate, jobs

router = APIRouter(tags=["queue"])
SHOWN = 100


@router.get("/hackathons/{hackathon_id}/queue")
def get_queue(hackathon: AdminHackathon, db: Db) -> QueueOut:
    state = db.get_one(QueueState, 1)
    counts = {
        row[0]: row[1]
        for row in db.execute(
            select(Job.state, func.count())
            .where(Job.hackathon_id == hackathon.id)
            .group_by(Job.state)
        )
    }
    projects = {
        row[0]: row[1]
        for row in db.execute(
            select(Submission.status, func.count())
            .where(Submission.hackathon_id == hackathon.id, Submission.is_kept.is_(True))
            .group_by(Submission.status)
        )
    }
    first = case(
        {JobState.RUNNING: 0, JobState.FAILED: 1, JobState.QUEUED: 2}, value=Job.state, else_=3
    )
    rows = db.execute(
        select(Job, Submission.team_name)
        .outerjoin(Submission, Submission.id == Job.submission_id)
        .where(Job.hackathon_id == hackathon.id)
        .order_by(first, case((Job.state == JobState.DONE, -Job.id), else_=Job.id))
        .limit(SHOWN)
    )
    seen = state.worker_seen_at
    return QueueOut(
        paused=state.paused,
        worker_online=bool(seen and datetime.now(UTC) - seen < timedelta(seconds=30))
        or db.scalar(select(Job.id).where(Job.state == JobState.RUNNING).limit(1)) is not None,
        waiting=counts.get(JobState.QUEUED, 0),
        running=counts.get(JobState.RUNNING, 0),
        failed=counts.get(JobState.FAILED, 0),
        done=counts.get(JobState.DONE, 0),
        projects=projects,
        undecided_teams=db.scalar(
            select(func.count(func.distinct(Submission.team_key))).where(
                Submission.hackathon_id == hackathon.id, Submission.is_kept.is_(None)
            )
        )
        or 0,
        blockers=gate.blockers(db, hackathon),
        jobs=[
            JobOut(
                id=job.id,
                kind=job.kind,
                round=job.round,
                state=job.state,
                attempts=job.attempts,
                error=job.error,
                team_name=team,
                submission_id=job.submission_id,
                created_at=job.created_at,
                started_at=job.started_at,
                finished_at=job.finished_at,
            )
            for job, team in rows
        ],
    )


def _set_paused(db: Db, admin: AdminUser, paused: bool) -> None:
    state = db.get_one(QueueState, 1, with_for_update=True)
    if state.paused != paused:
        state.paused = paused
        state.paused_by = admin.user.id if paused else None
        state.paused_at = datetime.now(UTC) if paused else None
        action = "QUEUE_PAUSED" if paused else "QUEUE_RESUMED"
        audit.record(db, admin.actor, action, "queue")
    db.commit()


@router.post("/queue/pause", status_code=204)
def pause_queue(admin: AdminUser, db: Db) -> None:
    """For all hackathons. The job that is running now still finishes."""
    _set_paused(db, admin, True)


@router.post("/queue/resume", status_code=204)
def resume_queue(admin: AdminUser, db: Db) -> None:
    _set_paused(db, admin, False)


@router.post("/queue/jobs/{job_id}/retry", status_code=204)
def retry_job(job_id: int, admin: AdminUser, db: Db) -> None:
    job = db.scalar(select(Job).where(Job.id == job_id).with_for_update())
    if job is None:
        raise not_found("job")
    newer = select(Job.id).where(
        Job.id > job.id,
        Job.kind == job.kind,
        Job.hackathon_id == job.hackathon_id,
        Job.submission_id.is_not_distinct_from(job.submission_id),
    )
    if job.state != JobState.FAILED or db.scalar(newer.limit(1)):
        raise AppError(
            409, "NOT_FAILED", "Only a failed job that was not repeated can be tried again."
        )
    job.state, job.attempts, job.run_after = JobState.QUEUED, 0, datetime.now(UTC)
    job.error = job.finished_at = None
    jobs.note(db, job, "RETRIED", "By an Admin")
    audit.record(db, admin.actor, "JOB_RETRIED", "job", job.id, hackathon_id=job.hackathon_id)
    db.commit()
