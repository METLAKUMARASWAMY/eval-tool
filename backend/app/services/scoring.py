"""The scoring rules (section 3.2). Plain functions on Decimal, without database or network."""

from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal

from app.models import Outcome, RunStatus

GAP_LIMIT = Decimal("5.0")
# Below this share of valid evidence, a judge's marks are not trusted.
EVIDENCE_LIMIT = Decimal("0.70")
PACKING_FLAGS = ("TRIMMED_CORE", "INJECTION_SUSPECTED")


@dataclass(frozen=True)
class Marks:
    """One judge's result in this round. The total is None when there is no usable answer."""

    status: RunStatus
    total: Decimal | None
    evidence_valid: int
    evidence_total: int


@dataclass(frozen=True)
class Result:
    outcome: Outcome
    reasons: tuple[str, ...]
    gap: Decimal | None
    final_score: Decimal | None


def weak_evidence(marks: Marks) -> bool:
    if marks.status != RunStatus.OK:
        return False
    # An answer without any evidence is weak as well.
    return marks.evidence_total == 0 or (
        Decimal(marks.evidence_valid) < EVIDENCE_LIMIT * marks.evidence_total
    )


def decide(
    round_number: int, a: Marks, b: Marks, flags: Sequence[str], second_round: bool = True
) -> Result:
    """Uses only this round. Earlier totals are not even an input."""
    reasons = [flag for flag in PACKING_FLAGS if flag in flags]
    for status in (RunStatus.MODEL_FAILED, RunStatus.INVALID_OUTPUT):
        if status in (a.status, b.status):
            reasons.append(status.value)
    if weak_evidence(a) or weak_evidence(b):
        reasons.append("WEAK_EVIDENCE")

    if a.total is None or b.total is None:
        return Result(Outcome.REVIEW, tuple(reasons), None, None)
    gap = abs(a.total - b.total)
    too_far = gap > GAP_LIMIT
    if too_far and round_number == 1 and second_round and not reasons:
        return Result(Outcome.ROUND_2, (), gap, None)
    if too_far and (round_number == 2 or not second_round):
        reasons.append("SCORE_GAP")
    if reasons:
        return Result(Outcome.REVIEW, tuple(reasons), gap, None)
    return Result(Outcome.FINAL, (), gap, max(a.total, b.total))  # Never the average.
