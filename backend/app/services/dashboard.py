"""Numbers for the dashboard that are not in the list of results: criteria and the queue."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import (
    CriterionScore,
    Hackathon,
    Job,
    JobKind,
    JobState,
    ModelRun,
    QueueState,
    Rubric,
    Submission,
)
from app.services.results import Results

NEXT = 4
RECENT = 50


@dataclass(frozen=True)
class CriterionAverage:
    name: str
    max_marks: Decimal
    a: Decimal
    b: Decimal


def criteria(db: Session, results: Results) -> list[CriterionAverage]:
    """The average mark of each judge, over the projects that both judges marked."""
    runs = [run for row in results.rows if row.gap is not None for run in row.runs]
    if not runs or results.rubric_id is None:
        return []
    found: dict[tuple[UUID, str], Decimal] = {
        (criterion_id, judge): Decimal(average).quantize(Decimal("0.1"), ROUND_HALF_UP)
        for criterion_id, judge, average in db.execute(
            select(CriterionScore.criterion_id, ModelRun.judge, func.avg(CriterionScore.score))
            .join(ModelRun, ModelRun.id == CriterionScore.run_id)
            .where(CriterionScore.run_id.in_(runs))
            .group_by(CriterionScore.criterion_id, ModelRun.judge)
        )
    }
    return [
        CriterionAverage(c.name, c.max_marks, found[c.id, "A"], found[c.id, "B"])
        for c in db.get_one(Rubric, results.rubric_id).criteria
    ]


@dataclass(frozen=True)
class Task:
    team_name: str | None
    kind: str
    round: int | None
    started_at: datetime | None


@dataclass(frozen=True)
class QueueNow:
    waiting: int
    paused: bool
    current: Task | None
    next: list[Task]
    # Unknown until at least one project was evaluated.
    finishes_at: datetime | None


def _finish(db: Session, hackathon: Hackathon, stopped: bool) -> datetime | None:
    """From how long the last evaluations took. The queue is shared by all hackathons."""
    evaluate = Job.kind == JobKind.EVALUATE
    open_jobs = Job.state.in_([JobState.QUEUED, JobState.RUNNING])
    last = db.scalar(
        select(func.max(Job.id)).where(evaluate, open_jobs, Job.hackathon_id == hackathon.id)
    )
    if last is None or stopped:
        return None
    ahead = db.scalar(
        select(func.count())
        .select_from(Job)
        .join(Hackathon, Hackathon.id == Job.hackathon_id)
        .where(evaluate, open_jobs, Job.id <= last, Hackathon.evaluation_paused.is_(None))
    )
    recent = db.execute(
        select(Job.round, func.extract("epoch", Job.finished_at - Job.started_at))
        .where(evaluate, Job.state == JobState.DONE, Job.started_at.is_not(None))
        .order_by(Job.id.desc())
        .limit(RECENT)
    ).all()
    if not recent:
        return None
    average = sum(float(r[1]) for r in recent) / len(recent)
    first = sum(1 for r in recent if r[0] != 2)
    # Some projects come back for round 2, as often as they did recently.
    again = len(recent) / max(1, first)
    return datetime.now(UTC) + timedelta(seconds=average * (ahead or 0) * again)


def queue(db: Session, hackathon: Hackathon) -> QueueNow:
    here = Job.hackathon_id == hackathon.id
    waiting = db.scalar(
        select(func.count()).select_from(Job).where(here, Job.state == JobState.QUEUED)
    )
    rows = db.execute(
        select(Job.state, Submission.team_name, Job.kind, Job.round, Job.started_at)
        .outerjoin(Submission, Submission.id == Job.submission_id)
        .where(here, Job.state.in_([JobState.RUNNING, JobState.QUEUED]))
        .order_by(Job.state.desc(), Job.id)
        .limit(NEXT + 1)
    ).all()
    tasks = [(row[0], Task(*row[1:])) for row in rows]
    stopped = bool(db.scalar(select(QueueState.paused))) or bool(hackathon.evaluation_paused)
    return QueueNow(
        waiting=waiting or 0,
        paused=stopped,
        current=next((t for state, t in tasks if state == JobState.RUNNING), None),
        next=[t for state, t in tasks if state == JobState.QUEUED][:NEXT],
        finishes_at=_finish(db, hackathon, stopped),
    )
