from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field

from app.models import Outcome, RunStatus
from app.schemas.common import Out, Strict

Budget = Annotated[Decimal, Field(gt=0, le=100_000, max_digits=8, decimal_places=2)]


class EvaluationStart(Strict):
    """The number of projects the Admin saw and confirmed."""

    projects: Annotated[int, Field(ge=1)]
    max_budget_usd: Budget | None = None


class BudgetIn(Strict):
    max_budget_usd: Budget | None


class PlanOut(Out):
    """The most it can use. Real use is normally lower."""

    projects: int
    tokens: int
    cost: float
    tokens_two_rounds: int
    cost_two_rounds: float


class JudgeOut(Out):
    judge: str
    model: str


class LimitOut(Out):
    judge: str
    window: str
    used: int
    limit: int


class EvaluationOut(Out):
    started_at: datetime | None
    # BUDGET, JUDGE_SETUP or JUDGES_CHANGED
    paused: str | None
    paused_detail: str | None
    mode: str
    judges: list[JudgeOut]
    reevaluation_round: bool
    # For the projects that still wait, and for all clean projects after a rubric change.
    plan: PlanOut
    plan_again: PlanOut
    spent_tokens: int
    spent_usd: float
    max_budget_usd: float | None
    # 80% or more of the budget is used.
    budget_warning: bool
    limits: list[LimitOut]


class EvidenceOut(Out):
    type: Literal["found", "missing"]
    file: str | None = None
    lines: str | None = None
    quote: str | None = None
    looked_in: list[str] | None = None
    # Checked by the server. The judge does not decide this.
    valid: bool


class StrengthOut(Out):
    reason: str
    evidence: EvidenceOut


class DeductionOut(Out):
    marks_lost: float
    reason: str
    cause: str
    evidence: EvidenceOut
    how_to_improve: str


class ScoreOut(Out):
    criterion_id: UUID
    score: float
    strengths: list[StrengthOut]
    deductions: list[DeductionOut]


class RunOut(Out):
    judge: str
    model: str
    status: RunStatus
    problem: str | None
    total: float | None
    overall_feedback: str | None
    confidence: float | None
    evidence_valid: int
    evidence_total: int
    scores: list[ScoreOut]


class RoundOut(Out):
    round: int
    gap: float | None
    outcome: Outcome
    reasons: list[str]
    final_score: float | None
    judges: dict[str, RunOut]


class CriterionName(Out):
    id: UUID
    name: str
    description: str
    max_marks: float


class OldResult(Out):
    rubric_version: int
    round: int
    total_a: float | None
    total_b: float | None
    outcome: Outcome
    final_score: float | None
    superseded_at: datetime


class ResultOut(Out):
    test_mode: bool
    rubric_version: int | None
    criteria: list[CriterionName]
    rounds: list[RoundOut]
    superseded: list[OldResult]
