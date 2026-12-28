"""Starts, continues, stops and repeats the evaluation of one hackathon.

The caller holds the lock on the hackathon for everything that changes something here.
"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from app.core.config import CoreSettings, Judge
from app.core.errors import AppError
from app.models import (
    Hackathon,
    Job,
    JobKind,
    JobState,
    LlmUsage,
    ManualReview,
    ModelRun,
    Outcome,
    PackedFile,
    ProblemVersion,
    Rubric,
    Submission,
    SubmissionStatus,
    Superseded,
    Verification,
)
from app.services import gate, jobs
from app.services.status import move

BUDGET, JUDGE_SETUP, JUDGES_CHANGED = "BUDGET", "JUDGE_SETUP", "JUDGES_CHANGED"
_MILLION = Decimal(1_000_000)
# Statuses of a project that has, or soon will have, a result.
EVALUATED = (
    SubmissionStatus.EVALUATING,
    SubmissionStatus.VERIFYING,
    SubmissionStatus.AUTO_FINALISED,
    SubmissionStatus.NEEDS_REVIEW,
    SubmissionStatus.MANUALLY_FINALISED,
)


def setup_of(settings: CoreSettings) -> dict[str, Any]:
    a, b = settings.judges
    return {
        "mode": settings.llm_mode,
        "judge_a": a.model,
        "judge_b": b.model,
        "reevaluation_round": settings.reevaluation_round,
    }


def judges_changed(hackathon: Hackathon, settings: CoreSettings) -> bool:
    """Judges never change in the middle of a hackathon."""
    now = setup_of(settings)
    old = hackathon.evaluation_setup or now
    return any(old[key] != now[key] for key in ("mode", "judge_a", "judge_b"))


def cost(judge: Judge, input_tokens: int, output_tokens: int) -> Decimal:
    amount = (judge.price_in * input_tokens + judge.price_out * output_tokens) / _MILLION
    return amount.quantize(Decimal("0.000001"))


def _problem(db: Session, hackathon: Hackathon) -> ProblemVersion:
    return db.scalars(
        select(ProblemVersion).where(
            ProblemVersion.hackathon_id == hackathon.id, ProblemVersion.is_current
        )
    ).one()


def _overhead(
    db: Session, hackathon: Hackathon, rubric: Rubric | None, problem_tokens: int | None = None
) -> int:
    """Tokens of the instructions, problem statement and rubric. Counted a little too high."""
    if problem_tokens is None:
        problem = _problem(db, hackathon)
        problem_tokens = problem.tokens or len(problem.text)
    text = 0
    for c in rubric.criteria if rubric else ():
        text += len(c.name + c.description + c.low + c.medium + c.high) + 120
    return problem_tokens + text // 3 + 750


def request_tokens(db: Session, hackathon: Hackathon, submission_id: UUID) -> dict[str, int]:
    """Input tokens of one request, for each judge."""
    row = db.execute(
        select(PackedFile.tokens_a, PackedFile.tokens_b).where(
            PackedFile.submission_id == submission_id
        )
    ).one()
    more = _overhead(db, hackathon, gate.active_rubric(db, hackathon.id))
    return {"A": row[0] + more, "B": row[1] + more}


@dataclass(frozen=True)
class Estimate:
    """The most it can use, if every answer has the full length."""

    projects: int
    tokens: int
    cost: Decimal
    tokens_two_rounds: int
    cost_two_rounds: Decimal


def estimate(
    db: Session,
    hackathon: Hackathon,
    settings: CoreSettings,
    *,
    again: bool = False,
    problem_tokens: int | None = None,
) -> Estimate:
    """For the projects that still wait, or (again) for all clean projects."""
    statuses = (SubmissionStatus.QUEUED, *(EVALUATED if again else ()))
    row = db.execute(
        select(
            func.count(),
            func.coalesce(func.sum(PackedFile.tokens_a), 0),
            func.coalesce(func.sum(PackedFile.tokens_b), 0),
        )
        .select_from(Submission)
        .join(PackedFile, PackedFile.submission_id == Submission.id)
        .where(
            Submission.hackathon_id == hackathon.id,
            Submission.is_kept.is_(True),
            Submission.status.in_(statuses),
        )
    ).one()
    count, rubric = row[0], gate.active_rubric(db, hackathon.id)
    more = _overhead(db, hackathon, rubric, problem_tokens)
    tokens, money, output = 0, Decimal(0), count * settings.judge_max_output_tokens
    for judge, packed in zip(settings.judges, row[1:], strict=True):
        tokens += int(packed) + count * more + output
        money += cost(judge, int(packed) + count * more, output)
    rounds = 2 if settings.reevaluation_round else 1
    return Estimate(count, tokens, money, tokens * rounds, money * rounds)


def spent(db: Session, hackathon_id: UUID) -> tuple[int, Decimal]:
    row = db.execute(
        select(
            func.coalesce(func.sum(LlmUsage.input_tokens + LlmUsage.output_tokens), 0),
            func.coalesce(func.sum(LlmUsage.cost_usd), 0),
        ).where(LlmUsage.hackathon_id == hackathon_id)
    ).one()
    return int(row[0]), Decimal(row[1])


@dataclass(frozen=True)
class Limit:
    judge: str
    window: str
    used: int
    limit: int
    # When enough old use has left the window for one more request.
    free_at: datetime | None = None


def limits(db: Session, judge: Judge, need: int = 0) -> list[Limit]:
    """Use of the provider's token limits, over all hackathons."""
    found = []
    now = datetime.now(UTC)
    for window, limit, length in (
        ("minute", judge.tokens_per_minute, timedelta(minutes=1)),
        ("day", judge.tokens_per_day, timedelta(days=1)),
    ):
        if not limit:
            continue
        rows = db.execute(
            select(LlmUsage.at, LlmUsage.input_tokens + LlmUsage.output_tokens)
            .where(LlmUsage.judge == judge.name, LlmUsage.at > now - length)
            .order_by(LlmUsage.at)
        ).all()
        used = left = sum(row[1] for row in rows)
        free_at = None
        for at, tokens in rows:
            if left + need <= limit:
                break
            left, free_at = left - tokens, at + length
        found.append(Limit(judge.name, window, used, limit, free_at))
    return found


def current_verification(db: Session, submission_id: UUID) -> Verification | None:
    return db.scalar(
        select(Verification)
        .where(Verification.submission_id == submission_id, Verification.superseded_at.is_(None))
        .order_by(Verification.round.desc())
        .limit(1)
    )


def next_round(db: Session, submission_id: UUID) -> int:
    """Go on where it stopped. Round 2 only when the rules asked for it."""
    last = current_verification(db, submission_id)
    return 2 if last and last.outcome == Outcome.ROUND_2 else 1


def queue(db: Session, hackathon: Hackathon) -> int:
    """Queue every clean project that waits, once evaluation was started and nothing blocks it."""
    if not hackathon.evaluation_started_at or gate.blockers(db, hackathon):
        return 0
    waiting = select(Job.submission_id).where(
        Job.hackathon_id == hackathon.id,
        Job.kind == JobKind.EVALUATE,
        Job.state.in_([JobState.QUEUED, JobState.RUNNING]),
    )
    ids = db.scalars(
        select(Submission.id)
        .where(
            Submission.hackathon_id == hackathon.id,
            Submission.is_kept.is_(True),
            Submission.status == SubmissionStatus.QUEUED,
            Submission.id.not_in(waiting),
        )
        .order_by(Submission.uploaded_at, Submission.id)
    ).all()
    for submission_id in ids:
        job = jobs.add(db, JobKind.EVALUATE, hackathon.id, submission_id)
        job.round = next_round(db, submission_id)
    db.flush()
    return len(ids)


def withdraw(db: Session, submission_ids: list[UUID]) -> None:
    """Keep the old results, but never use them again."""
    now = datetime.now(UTC)
    for table in (Verification, ModelRun):
        db.execute(
            update(table)
            .where(table.submission_id.in_(submission_ids), table.superseded_at.is_(None))
            .values(superseded_at=now)
        )
    db.execute(
        update(ManualReview)
        .where(ManualReview.submission_id.in_(submission_ids), ManualReview.superseded_at.is_(None))
        .values(superseded_at=now, superseded_why=Superseded.WITHDRAWN)
    )


def start(
    db: Session,
    hackathon: Hackathon,
    settings: CoreSettings,
    projects: int,
    budget: Decimal | None,
) -> Estimate:
    if hackathon.evaluation_started_at:
        raise AppError(409, "ALREADY_STARTED", "The evaluation has already started.")
    if reasons := gate.blockers(db, hackathon):
        raise AppError(409, "NOT_READY", " ".join(reasons))
    plan = estimate(db, hackathon, settings)
    if not plan.projects:
        raise AppError(409, "NO_CLEAN_PROJECTS", "No project is ready to be evaluated.")
    if plan.projects != projects:
        raise AppError(
            409, "PLAN_CHANGED", "The number of projects changed. Look at the numbers again."
        )
    if _other_judges_before(db, hackathon, settings):
        raise AppError(
            409,
            "JUDGES_CHANGED",
            "The judges in the server settings are not the ones that marked the other projects. "
            "Put the old settings back.",
        )
    now = datetime.now(UTC)
    hackathon.evaluation_started_at, hackathon.evaluation_paused = now, None
    setup = setup_of(settings)
    if hackathon.evaluation_setup and _has_results(db, hackathon):
        # Started again after it was cancelled: the same rules for every project.
        setup["reevaluation_round"] = hackathon.evaluation_setup["reevaluation_round"]
    hackathon.evaluation_setup, hackathon.max_budget_usd = setup, budget
    rubric = gate.active_rubric(db, hackathon.id)
    if rubric:
        rubric.used_at = rubric.used_at or now
    problem = _problem(db, hackathon)
    problem.used_at = problem.used_at or now
    db.flush()
    queue(db, hackathon)
    return plan


def cancel(db: Session, hackathon: Hackathon) -> int:
    """Nothing more is sent. Finished results stay, and it can be started again later.

    A project that is with the judges right now still gets its answers, because they are paid for.
    Its next step does not start.
    """
    unfinished = select(Submission.id).where(
        Submission.hackathon_id == hackathon.id,
        Submission.is_kept.is_(True),
        Submission.status.in_(
            [
                SubmissionStatus.UPLOADED,
                SubmissionStatus.PACKED,
                SubmissionStatus.QUEUED,
                SubmissionStatus.EVALUATING,
                SubmissionStatus.VERIFYING,
            ]
        ),
    )
    if db.scalar(unfinished.limit(1)) is None:
        raise AppError(409, "FINISHED", "Every project is finished, so nothing can be cancelled.")
    hackathon.evaluation_started_at = hackathon.evaluation_paused = None
    waiting = db.scalars(
        select(Job)
        .where(
            Job.hackathon_id == hackathon.id,
            Job.kind == JobKind.EVALUATE,
            Job.state.in_([JobState.QUEUED, JobState.FAILED]),
        )
        .with_for_update()
    ).all()
    for job in waiting:
        jobs.finish(db, job, "Cancelled by an Admin")
        submission = db.get_one(Submission, job.submission_id, with_for_update=True)
        if submission.status == SubmissionStatus.EVALUATING:
            move(submission, SubmissionStatus.QUEUED)
    db.flush()
    return len({job.submission_id for job in waiting})


def _has_results(db: Session, hackathon: Hackathon) -> bool:
    query = (
        select(ModelRun.id)
        .join(Submission, Submission.id == ModelRun.submission_id)
        .where(Submission.hackathon_id == hackathon.id, ModelRun.superseded_at.is_(None))
    )
    return db.scalar(query.limit(1)) is not None


def _other_judges_before(db: Session, hackathon: Hackathon, settings: CoreSettings) -> bool:
    """Are there results in use from other judges or another mode? They are never mixed."""
    a, b = settings.judges
    return (
        db.scalar(
            select(ModelRun.id)
            .join(Submission, Submission.id == ModelRun.submission_id)
            .where(
                Submission.hackathon_id == hackathon.id,
                ModelRun.superseded_at.is_(None),
                or_(
                    ModelRun.mode != settings.llm_mode,
                    (ModelRun.judge == "A") & (ModelRun.model != a.model),
                    (ModelRun.judge == "B") & (ModelRun.model != b.model),
                ),
            )
            .limit(1)
        )
        is not None
    )


def other_rubric_used(db: Session, hackathon_id: UUID, rubric_id: UUID) -> bool:
    """Are there results in use that were made with a different rubric version?"""
    return any(
        db.scalar(
            select(table.id)
            .join(Submission, Submission.id == table.submission_id)
            .where(
                Submission.hackathon_id == hackathon_id,
                table.superseded_at.is_(None),
                table.rubric_id != rubric_id,
            )
            .limit(1)
        )
        for table in (ModelRun, ManualReview)
    )


def restart(db: Session, hackathon: Hackathon, settings: CoreSettings) -> int:
    """After a rubric change: evaluate all clean projects again from round 1."""
    done = list(
        db.scalars(
            select(Submission)
            .join(PackedFile, PackedFile.submission_id == Submission.id)
            .where(Submission.hackathon_id == hackathon.id, Submission.status.in_(EVALUATED))
        )
    )
    everyone = db.scalars(select(Submission.id).where(Submission.hackathon_id == hackathon.id))
    withdraw(db, list(everyone))
    for submission in done:
        move(submission, SubmissionStatus.QUEUED)
    # Reviewed by a person without any judge, because the ZIP could not be used.
    db.flush()
    for submission in db.scalars(
        select(Submission).where(
            Submission.hackathon_id == hackathon.id,
            Submission.status == SubmissionStatus.MANUALLY_FINALISED,
        )
    ):
        move(submission, SubmissionStatus.NEEDS_REVIEW)
    old_jobs = db.scalars(
        select(Job).where(
            Job.hackathon_id == hackathon.id,
            Job.kind.in_([JobKind.EVALUATE, JobKind.VERIFY]),
            Job.state.in_([JobState.QUEUED, JobState.FAILED]),
        )
    )
    for job in old_jobs:
        jobs.finish(db, job, "Replaced, because the rubric changed")
    if hackathon.evaluation_started_at:
        hackathon.evaluation_setup = setup_of(settings)
    if hackathon.evaluation_paused == JUDGES_CHANGED:
        hackathon.evaluation_paused = None
    db.flush()
    return len(done)
