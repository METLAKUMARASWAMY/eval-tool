"""Collects what a report says from the database, and nothing else. No LLM is involved.

The facts of a manual review are saved once with the review, so an old report never changes.
"""

from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    CriterionScore,
    Hackathon,
    ManualReview,
    ModelRun,
    Outcome,
    Rubric,
    Start,
    Submission,
    User,
    Verification,
)
from app.schemas.common import Out

FAILED = {
    "MODEL_FAILED": "could not complete its evaluation",
    "INVALID_OUTPUT": "gave an answer that did not follow the rules",
}


class RoundFacts(Out):
    round: int
    total_a: Decimal | None
    total_b: Decimal | None
    gap: Decimal | None
    # Why there is no total, in plain words.
    failed_a: str | None = None
    failed_b: str | None = None


class Lost(Out):
    marks: Decimal
    reason: str
    cause: str
    where: str
    confirmed: bool
    improve: str


class CriterionFacts(Out):
    name: str
    maximum: Decimal
    a: Decimal | None
    b: Decimal | None
    final: Decimal
    changed: bool = False
    reason: str | None = None
    lost_a: list[Lost]
    lost_b: list[Lost]


class ReportFacts(Out):
    hackathon: str
    team: str
    submission_id: UUID
    rubric_version: int
    # The version of the review. Automatic scores have none.
    version: int | None = None
    date: datetime
    test_mode: bool
    codes: list[str]
    # Why the ZIP could not be used, when no judge was called.
    problem: str | None = None
    rounds: list[RoundFacts]
    criteria: list[CriterionFacts]
    final_score: Decimal
    # The judge whose marks were the start of a review, or whose total became the final score.
    started_from: Start
    justification: str | None = None
    reviewer: str | None = None


def _lost(item: dict[str, Any]) -> Lost:
    evidence = item["evidence"]
    if evidence["type"] == "missing":
        where = "Not found in " + ", ".join(evidence["looked_in"])
    else:
        where = f'{evidence["file"]}, line {evidence["lines"]}: "{evidence["quote"]}"'
    return Lost(
        marks=Decimal(str(item["marks_lost"])),
        reason=item["reason"],
        cause=item["cause"],
        where=where,
        confirmed=evidence["valid"],
        improve=item["how_to_improve"],
    )


def current_rounds(db: Session, submission_id: UUID) -> list[Verification]:
    return list(
        db.scalars(
            select(Verification)
            .where(
                Verification.submission_id == submission_id, Verification.superseded_at.is_(None)
            )
            .order_by(Verification.round)
        )
    )


def last_runs(db: Session, rounds: list[Verification]) -> dict[str, ModelRun]:
    """Both judges of the last round. Empty if no judge was called."""
    if not rounds:
        return {}
    return {
        "A": db.get_one(ModelRun, rounds[-1].run_a),
        "B": db.get_one(ModelRun, rounds[-1].run_b),
    }


def _round(db: Session, check: Verification) -> RoundFacts:
    failed = {}
    for name, run_id in (("a", check.run_a), ("b", check.run_b)):
        failed[f"failed_{name}"] = FAILED.get(db.get_one(ModelRun, run_id).status)
    return RoundFacts(
        round=check.round, total_a=check.total_a, total_b=check.total_b, gap=check.gap, **failed
    )


def _facts(
    db: Session, submission: Submission, rubric: Rubric, review: ManualReview | None
) -> ReportFacts:
    rounds = current_rounds(db, submission.id)
    runs = last_runs(db, rounds)
    scores: dict[str, dict[UUID, CriterionScore]] = {
        judge: {s.criterion_id: s for s in run.scores} for judge, run in runs.items()
    }
    if review:
        start, final_score = Start(review.started_from), review.final_score
        marked = {item.criterion_id: item for item in review.items}
    else:
        last = rounds[-1]
        if last.final_score is None or last.total_a is None or last.total_b is None:
            raise LookupError("This project has no final score.")
        start = Start.A if last.total_a >= last.total_b else Start.B
        final_score, marked = last.final_score, {}
    criteria = []
    for c in rubric.criteria:
        a, b = (scores.get(judge, {}).get(c.id) for judge in ("A", "B"))
        item = marked.get(c.id)
        chosen = a if start == Start.A else b
        criteria.append(
            CriterionFacts(
                name=c.name,
                maximum=c.max_marks,
                a=a.score if a else None,
                b=b.score if b else None,
                final=item.mark if item else chosen.score if chosen else Decimal(0),
                changed=bool(item and item.mark != item.start_mark),
                reason=item.reason if item else None,
                lost_a=[_lost(d) for d in a.deductions] if a else [],
                lost_b=[_lost(d) for d in b.deductions] if b else [],
            )
        )
    reviewer = db.get_one(User, review.reviewer_id).name if review else None
    return ReportFacts(
        hackathon=db.get_one(Hackathon, submission.hackathon_id).name,
        team=submission.team_name,
        submission_id=submission.id,
        rubric_version=rubric.version,
        version=review.version if review else None,
        date=review.created_at if review else rounds[-1].created_at,
        test_mode=any(run.mode != "live" for run in runs.values()),
        codes=reason_codes(submission, rounds),
        problem=None if rounds else submission.problem,
        rounds=[_round(db, r) for r in rounds],
        criteria=criteria,
        final_score=final_score,
        started_from=start,
        justification=review.justification if review else None,
        reviewer=reviewer,
    )


def reason_codes(submission: Submission, rounds: list[Verification]) -> list[str]:
    """Why a person has to decide. Without a judge's answer it is what the packer found."""
    return list(rounds[-1].reasons) if rounds else list(submission.flags)


def of_review(
    db: Session, submission: Submission, rubric: Rubric, review: ManualReview
) -> ReportFacts:
    return _facts(db, submission, rubric, review)


def of_automatic(db: Session, submission: Submission) -> ReportFacts:
    rounds = current_rounds(db, submission.id)
    if not rounds or rounds[-1].outcome != Outcome.FINAL:
        raise LookupError("This project has no final score.")
    return _facts(db, submission, db.get_one(Rubric, rounds[-1].rubric_id), None)
