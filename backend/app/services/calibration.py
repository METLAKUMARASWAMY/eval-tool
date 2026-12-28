"""Compares the app with human scores.

A calibration set is a hackathon that nobody but an Admin sees. Its projects go through the same
gate, the same judges and the same scoring rules, three times. Every result is kept, good or bad.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import CoreSettings
from app.core.errors import AppError
from app.models import (
    CalibrationResult,
    CalibrationRun,
    GoldSample,
    Hackathon,
    PackedFile,
    RunState,
    Submission,
    SubmissionStatus,
    Verification,
)
from app.services import audit, evaluation, gate

REPEATS = 3
MIN_PROJECTS = 10
CLOSE = Decimal(5)
TARGET_ERROR, TARGET_WITHIN, TARGET_SPEARMAN = Decimal(5), Decimal(80), Decimal("0.7")
_OUT = (SubmissionStatus.ON_HOLD, SubmissionStatus.DISQUALIFIED)

Pair = tuple[Decimal, Decimal]  # The human score, and the score to compare with it.


@dataclass(frozen=True)
class Metrics:
    """None: there is not enough to calculate it."""

    compared: int
    mean_error: Decimal | None
    within_5: Decimal | None
    signed_error: Decimal | None
    spearman: Decimal | None

    @property
    def error_met(self) -> bool | None:
        return None if self.mean_error is None else self.mean_error <= TARGET_ERROR

    @property
    def within_met(self) -> bool | None:
        return None if self.within_5 is None else self.within_5 >= TARGET_WITHIN

    @property
    def spearman_met(self) -> bool | None:
        return None if self.spearman is None else self.spearman >= TARGET_SPEARMAN


def _ranks(values: Sequence[Decimal]) -> list[Decimal]:
    """Equal values get the average of their places."""
    ordered = sorted(values)
    return [Decimal(2 * ordered.index(v) + ordered.count(v) + 1) / 2 for v in values]


def spearman(pairs: Sequence[Pair]) -> Decimal | None:
    if len(pairs) < 3:
        return None
    x, y = (_ranks([p[side] for p in pairs]) for side in (0, 1))
    mean = Decimal(len(pairs) + 1) / 2
    both = sum(((a - mean) * (b - mean) for a, b in zip(x, y, strict=True)), Decimal(0))
    spread_x = sum(((a - mean) ** 2 for a in x), Decimal(0))
    spread_y = sum(((b - mean) ** 2 for b in y), Decimal(0))
    if not spread_x or not spread_y:
        return None  # All scores are the same, so there is no order to compare.
    return both / (spread_x * spread_y).sqrt()


def measure(projects: Sequence[Sequence[Pair]]) -> Metrics:
    """Errors over every repeat. The order (Spearman) over the average of each project."""
    pairs = [pair for repeats in projects for pair in repeats]
    if not pairs:
        return Metrics(0, None, None, None, None)
    errors = [score - human for human, score in pairs]
    count = Decimal(len(errors))
    averages = [
        (repeats[0][0], sum((s for _, s in repeats), Decimal(0)) / len(repeats))
        for repeats in projects
        if repeats
    ]
    return Metrics(
        compared=len(errors),
        mean_error=sum((abs(e) for e in errors), Decimal(0)) / count,
        within_5=100 * sum(abs(e) <= CLOSE for e in errors) / count,
        signed_error=sum(errors, Decimal(0)) / count,
        spearman=spearman(averages),
    )


def running(db: Session, hackathon_id: UUID) -> CalibrationRun | None:
    return db.scalar(
        select(CalibrationRun).where(
            CalibrationRun.hackathon_id == hackathon_id, CalibrationRun.state == RunState.RUNNING
        )
    )


def not_running(db: Session, hackathon: Hackathon) -> None:
    """Projects, human scores and the rubric stay as they are during a run."""
    if hackathon.is_calibration and running(db, hackathon.id):
        raise AppError(
            409,
            "CALIBRATION_RUNNING",
            "A calibration run is going on. Wait until it ends, or stop it first.",
        )


def samples(db: Session, hackathon_id: UUID) -> list[tuple[Submission, Decimal | None]]:
    """The projects that take part, each with its human score. Copies and unusable ZIPs do not."""
    rows = db.execute(
        select(Submission, GoldSample.human_score)
        .join(PackedFile, PackedFile.submission_id == Submission.id)
        .outerjoin(GoldSample, GoldSample.submission_id == Submission.id)
        .where(
            Submission.hackathon_id == hackathon_id,
            Submission.is_kept.is_(True),
            Submission.status.not_in(_OUT),
        )
        .order_by(Submission.team_key)
    )
    return [(row[0], row[1]) for row in rows]


def blockers(db: Session, hackathon: Hackathon) -> list[str]:
    """Why a run cannot start. Empty when it can."""
    found = gate.blockers(db, hackathon)
    projects = samples(db, hackathon.id)
    if len(projects) < MIN_PROJECTS:
        found.append(f"At least {MIN_PROJECTS} usable projects are needed. There are now "
                     f"{len(projects)}.")  # fmt: skip
    if missing := sum(score is None for _, score in projects):
        found.append(
            ("1 project has" if missing == 1 else f"{missing} projects have") + " no human score."
        )
    return found


def start(
    db: Session,
    hackathon: Hackathon,
    settings: CoreSettings,
    user_id: UUID,
    projects: int,
    budget: Decimal | None,
) -> CalibrationRun:
    not_running(db, hackathon)
    if reasons := blockers(db, hackathon):
        raise AppError(409, "NOT_READY", " ".join(reasons))
    plan = evaluation.start(db, hackathon, settings, projects, budget)
    rubric = gate.active_rubric(db, hackathon.id)
    setup = hackathon.evaluation_setup or {}
    newest = db.scalar(
        select(func.max(CalibrationRun.number)).where(CalibrationRun.hackathon_id == hackathon.id)
    )
    if rubric is None:
        raise AppError(409, "NOT_READY", "There is no active rubric.")
    run = CalibrationRun(
        hackathon_id=hackathon.id,
        number=(newest or 0) + 1,
        rubric_id=rubric.id,
        mode=setup["mode"],
        judge_a=setup["judge_a"],
        judge_b=setup["judge_b"],
        projects=plan.projects,
        repeat=1,
        state=RunState.RUNNING,
        started_by=user_id,
    )
    db.add(run)
    db.flush()
    return run


def _start_over(db: Session, hackathon: Hackathon, settings: CoreSettings) -> None:
    """Put the last results away and let every project wait again, with the same judges."""
    setup = hackathon.evaluation_setup
    evaluation.restart(db, hackathon, settings)
    hackathon.evaluation_setup = setup


def _end(db: Session, hackathon: Hackathon, run: CalibrationRun, state: RunState) -> None:
    run.state, run.finished_at = state, datetime.now(UTC)
    hackathon.evaluation_started_at = hackathon.evaluation_paused = None
    db.flush()


def record(db: Session, hackathon: Hackathon, check: Verification, settings: CoreSettings) -> None:
    """Called when the rules have decided about one project. Starts the next repeat when needed."""
    run = running(db, hackathon.id)
    if run is None:
        return
    db.add(
        CalibrationResult(
            run_id=run.id,
            submission_id=check.submission_id,
            repeat=run.repeat,
            human_score=db.get_one(GoldSample, check.submission_id).human_score,
            total_a=check.total_a,
            total_b=check.total_b,
            final_score=check.final_score,
            reasons=list(check.reasons),
        )
    )
    db.flush()
    done = db.scalar(
        select(func.count())
        .select_from(CalibrationResult)
        .where(CalibrationResult.run_id == run.id, CalibrationResult.repeat == run.repeat)
    )
    if done != run.projects:
        return
    _start_over(db, hackathon, settings)
    if run.repeat < REPEATS:
        run.repeat += 1
        db.flush()
        evaluation.queue(db, hackathon)
        return
    _end(db, hackathon, run, RunState.DONE)
    audit.record(
        db,
        audit.Actor(),
        "CALIBRATION_FINISHED",
        "calibration",
        run.id,
        hackathon_id=hackathon.id,
        after={"run": run.number, "projects": run.projects, "mode": run.mode},
    )


def stop(db: Session, hackathon: Hackathon, settings: CoreSettings) -> CalibrationRun:
    run = running(db, hackathon.id)
    if run is None:
        raise AppError(409, "NOT_RUNNING", "No calibration run is going on.")
    _start_over(db, hackathon, settings)
    _end(db, hackathon, run, RunState.STOPPED)
    return run
