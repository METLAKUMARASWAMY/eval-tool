from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import select

from app.api.deps import AdminHackathon, AdminUser, Db, ReviewerHackathon, lock_hackathon
from app.core.config import get_settings
from app.core.errors import AppError, not_found
from app.models import (
    Hackathon,
    HackathonStatus,
    Job,
    JobKind,
    ModelRun,
    Rubric,
    Submission,
    Verification,
)
from app.schemas.results import (
    BudgetIn,
    CriterionName,
    EvaluationOut,
    EvaluationStart,
    JudgeOut,
    LimitOut,
    OldResult,
    PlanOut,
    ResultOut,
    RoundOut,
    RunOut,
)
from app.services import audit, evaluation, usage

router = APIRouter(prefix="/hackathons/{hackathon_id}", tags=["evaluation"])


def _out(db: Db, hackathon: Hackathon) -> EvaluationOut:
    settings = get_settings()
    # After the start, show what this hackathon really uses, not the newest server settings.
    setup = hackathon.evaluation_setup or evaluation.setup_of(settings)
    tokens, money = evaluation.spent(db, hackathon.id)
    detail = db.scalar(
        select(Job.error)
        .where(
            Job.hackathon_id == hackathon.id,
            Job.kind == JobKind.EVALUATE,
            Job.state == "QUEUED",
            Job.error.is_not(None),
        )
        .order_by(Job.id)
        .limit(1)
    )
    return EvaluationOut(
        started_at=hackathon.evaluation_started_at,
        paused=hackathon.evaluation_paused,
        paused_detail=detail if hackathon.evaluation_paused else None,
        mode=setup["mode"],
        judges=[JudgeOut(judge=j, model=setup[f"judge_{j.lower()}"]) for j in ("A", "B")],
        reevaluation_round=setup["reevaluation_round"],
        plan=PlanOut.model_validate(evaluation.estimate(db, hackathon, settings)),
        plan_again=PlanOut.model_validate(evaluation.estimate(db, hackathon, settings, again=True)),
        spent_tokens=tokens,
        spent_usd=float(money),
        max_budget_usd=hackathon.max_budget_usd,
        budget_warning=usage.near(money, hackathon.max_budget_usd),
        limits=[
            LimitOut.model_validate(limit)
            for judge in settings.judges
            for limit in evaluation.limits(db, judge)
        ],
    )


@router.get("/evaluation")
def get_evaluation(hackathon: AdminHackathon, db: Db) -> EvaluationOut:
    return _out(db, hackathon)


def _changeable(db: Db, hackathon: Hackathon, started: bool = True) -> None:
    lock_hackathon(db, hackathon)
    if hackathon.status == HackathonStatus.PUBLISHED:
        raise AppError(409, "PUBLISHED", "The results are published, so nothing can change.")
    if started and not hackathon.evaluation_started_at:
        raise AppError(409, "NOT_STARTED", "The evaluation has not started yet.")


@router.post("/evaluation")
def start_evaluation(
    body: EvaluationStart, hackathon: AdminHackathon, admin: AdminUser, db: Db
) -> EvaluationOut:
    _changeable(db, hackathon, started=False)
    if hackathon.is_calibration:
        raise AppError(409, "CALIBRATION", "Start this set on its Calibration page.")
    plan = evaluation.start(db, hackathon, get_settings(), body.projects, body.max_budget_usd)
    audit.record(
        db,
        admin.actor,
        "EVALUATION_STARTED",
        "hackathon",
        hackathon.id,
        hackathon_id=hackathon.id,
        after={
            **(hackathon.evaluation_setup or {}),
            "projects": plan.projects,
            "max_tokens": plan.tokens_two_rounds,
            "max_cost_usd": str(plan.cost_two_rounds),
            "budget_usd": str(body.max_budget_usd) if body.max_budget_usd else None,
        },
    )
    db.commit()
    return _out(db, hackathon)


@router.post("/evaluation/continue")
def continue_evaluation(hackathon: AdminHackathon, admin: AdminUser, db: Db) -> EvaluationOut:
    """After the cause of a stop was fixed. If it was not, it stops again before any request."""
    _changeable(db, hackathon)
    if hackathon.evaluation_paused:
        before = hackathon.evaluation_paused
        hackathon.evaluation_paused = None
        audit.record(
            db,
            admin.actor,
            "EVALUATION_CONTINUED",
            "hackathon",
            hackathon.id,
            hackathon_id=hackathon.id,
            before={"reason": before},
        )
    db.commit()
    return _out(db, hackathon)


@router.post("/evaluation/cancel")
def cancel_evaluation(hackathon: AdminHackathon, admin: AdminUser, db: Db) -> EvaluationOut:
    """Results so far stay. The projects that still wait can be started again."""
    _changeable(db, hackathon)
    if hackathon.is_calibration:
        raise AppError(409, "CALIBRATION", "Stop this run on its Calibration page.")
    waiting = evaluation.cancel(db, hackathon)
    audit.record(
        db,
        admin.actor,
        "EVALUATION_CANCELLED",
        "hackathon",
        hackathon.id,
        hackathon_id=hackathon.id,
        after={"projects_waiting": waiting},
    )
    db.commit()
    return _out(db, hackathon)


@router.put("/evaluation/budget")
def change_budget(
    body: BudgetIn, hackathon: AdminHackathon, admin: AdminUser, db: Db
) -> EvaluationOut:
    _changeable(db, hackathon)
    before, hackathon.max_budget_usd = hackathon.max_budget_usd, body.max_budget_usd
    if hackathon.evaluation_paused == evaluation.BUDGET:
        hackathon.evaluation_paused = None  # The worker compares with the new budget.
    audit.record(
        db,
        admin.actor,
        "BUDGET_CHANGED",
        "hackathon",
        hackathon.id,
        hackathon_id=hackathon.id,
        before={"budget_usd": str(before) if before else None},
        after={"budget_usd": str(body.max_budget_usd) if body.max_budget_usd else None},
    )
    db.commit()
    return _out(db, hackathon)


@router.get("/submissions/{submission_id}/evaluation")
def get_result(submission_id: UUID, hackathon: ReviewerHackathon, db: Db) -> ResultOut:
    """Both judges, all rounds. Not for Viewers."""
    found = db.scalar(
        select(Submission.id).where(
            Submission.id == submission_id, Submission.hackathon_id == hackathon.id
        )
    )
    if found is None:
        raise not_found("project")
    rows = db.execute(
        select(Verification, Rubric.version)
        .join(Rubric, Rubric.id == Verification.rubric_id)
        .where(Verification.submission_id == submission_id)
        .order_by(Verification.created_at, Verification.round)
    ).all()
    current = [row[0] for row in rows if row[0].superseded_at is None]
    rubric = db.get(Rubric, current[0].rubric_id) if current else None
    place = {c.id: n for n, c in enumerate(rubric.criteria)} if rubric else {}

    def run_out(run: ModelRun) -> RunOut:
        """The marks in the order of the rubric. The database returns them in any order."""
        shown = RunOut.model_validate(run)
        shown.scores.sort(key=lambda score: place[score.criterion_id])
        return shown

    rounds, modes = [], set()
    for check in current:
        runs = {"A": db.get_one(ModelRun, check.run_a), "B": db.get_one(ModelRun, check.run_b)}
        modes |= {run.mode for run in runs.values()}
        rounds.append(
            RoundOut(
                round=check.round,
                gap=check.gap,
                outcome=check.outcome,
                reasons=check.reasons,
                final_score=check.final_score,
                judges={name: run_out(run) for name, run in runs.items()},
            )
        )
    return ResultOut(
        test_mode=bool(modes - {"live"}),
        rubric_version=rubric.version if rubric else None,
        criteria=[CriterionName.model_validate(c) for c in rubric.criteria] if rubric else [],
        rounds=rounds,
        superseded=[
            OldResult(
                rubric_version=version,
                round=old.round,
                total_a=old.total_a,
                total_b=old.total_b,
                outcome=old.outcome,
                final_score=old.final_score,
                superseded_at=old.superseded_at,
            )
            for old, version in rows
            if old.superseded_at
        ],
    )
