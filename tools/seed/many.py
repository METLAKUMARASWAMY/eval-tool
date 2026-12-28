"""Fills one hackathon with many made-up teams, to test speed and full screens.

Only for tests: scripts/test-app.sh runs it in its temporary copy, and the backend tests import it.
It refuses to run in production. The numbers follow the scoring rules, because the database checks.
"""

import random
import sys
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    CriterionScore,
    Hackathon,
    Job,
    LlmUsage,
    ManualReview,
    ManualReviewCriterion,
    ModelRun,
    ProblemVersion,
    Role,
    Rubric,
    RubricCriterion,
    Submission,
    User,
    Verification,
)

FIRST = [
    "Copper",
    "Quiet",
    "Northern",
    "Paper",
    "Bright",
    "Seventh",
    "Hidden",
    "Rapid",
    "Amber",
    "Silver",
    "Open",
    "Curious",
]
SECOND = [
    "Lanterns",
    "Compilers",
    "Orbit",
    "Bridge",
    "Harbour",
    "Sparrows",
    "Circuit",
    "Meridian",
    "Foundry",
    "Signal",
]
SPECIAL = [
    "The Extraordinarily Persistent Builders of Slightly Over-Engineered Canteen Software",
    '=HYPERLINK("http://example.com","Click me")', "+Plus Team", "-Minus Team", "@At Team",
    'Quotes "and", commas', "小明 & నవీన్",
]  # fmt: skip
CRITERIA = {"Problem fit": 20, "Working product": 30, "Code quality": 25, "Idea": 15, "Docs": 10}
PLAN = {
    "AUTO_FINALISED": 128, "MANUALLY_FINALISED": 20, "NEEDS_REVIEW": 14, "ON_HOLD": 4,
    "DISQUALIFIED": 2, "FAILED": 4, "QUEUED": 28,
}  # fmt: skip
SETUP = {
    "mode": "fake", "judge_a": "openai/gpt-oss-120b", "judge_b": "qwen/qwen3-235b-a22b-2507",
    "reevaluation_round": True,
}  # fmt: skip


LOST = {
    "marks_lost": "1.0", "reason": "PRIVATE-JUDGE-TEXT", "cause": "Made up for a test. " * 15,
    "evidence": {"type": "missing", "looked_in": ["main.py"], "valid": True},
    "how_to_improve": "Nothing to do.",
}  # fmt: skip


def spread(total: Decimal, maxima: list[int]) -> list[Decimal]:
    """Share a total between the criteria, in whole tenths."""
    tenths, marks = int(total * 10), []
    for maximum in maxima:
        marks.append(tenths * maximum * 10 // 1000)
    for index in range(tenths - sum(marks)):
        marks[index % len(marks)] += 1
    return [Decimal(m) / 10 for m in marks]


def seed(
    db: Session, admin: UUID, name: str = "Two Hundred Teams", plan: dict[str, int] | None = None
) -> UUID:
    plan, rng = plan or PLAN, random.Random(5)  # noqa: S311
    now = datetime.now(UTC)
    # Stopped at the budget, so a running worker leaves these projects alone.
    hackathon = Hackathon(
        name=name, status="CLOSED", created_by=admin,
        closed_at=now, evaluation_started_at=now, evaluation_setup=SETUP,
        evaluation_paused="BUDGET", max_budget_usd=Decimal("3.40"),
    )  # fmt: skip
    db.add(hackathon)
    db.flush()
    statement = ProblemVersion(
        hackathon_id=hackathon.id,
        version=1,
        text="Made-up data for tests.",
        saved_by=admin,
        used_at=now,
    )
    db.add(statement)
    db.flush()
    level = {"description": "What to look at", "low": "Little", "medium": "Some", "high": "All"}
    rubric = Rubric(
        hackathon_id=hackathon.id, version=1, status="ACTIVE", created_by=admin, used_at=now,
        criteria=[RubricCriterion(position=i, name=n, max_marks=m, **level)
                  for i, (n, m) in enumerate(CRITERIA.items())],
    )  # fmt: skip
    db.add(rubric)
    db.flush()
    maxima = [int(c.max_marks) for c in rubric.criteria]
    kinds = [kind for kind, count in plan.items() for _ in range(count)]
    rng.shuffle(kinds)
    for number, kind in enumerate(kinds):
        pair = f"{FIRST[number % 12]} {SECOND[(number // 12) % 10]}"
        team = SPECIAL[number] if number < len(SPECIAL) else f"{pair} {number // 120 + 1}"
        failed = kind == "FAILED"
        project = Submission(
            id=uuid4(), hackathon_id=hackathon.id, team_name=team, team_key=team.casefold(),
            version=1, is_kept=True, status="QUEUED" if failed else kind, flags=[],
            file_name=f"team-{number}.zip", size_bytes=20_000 + number, zip_sha256="0" * 64,
            stored_name=f"seed-{hackathon.id.hex[:12]}-{number}.zip", uploaded_by=admin,
            uploaded_at=now - timedelta(minutes=number), checked_at=now,
        )  # fmt: skip
        db.add(project)
        db.flush()
        if failed:
            db.add(Job(hackathon_id=hackathon.id, submission_id=project.id, kind="EVALUATE",
                       round=1, state="FAILED", attempts=3, error="Made-up error"))  # fmt: skip
        if kind not in ("AUTO_FINALISED", "MANUALLY_FINALISED", "NEEDS_REVIEW"):
            continue
        a = Decimal(rng.randint(450, 900)) / 10
        gap = Decimal(rng.randint(0, 50) if kind == "AUTO_FINALISED" else rng.randint(51, 99)) / 10
        total = {"A": a, "B": a + gap if rng.random() < 0.6 else a - gap}
        runs = {}
        rounds = 1 if kind == "AUTO_FINALISED" else 2
        for judge in "AB":
            for turn in range(1, rounds + 1):
                run = ModelRun(
                    submission_id=project.id, rubric_id=rubric.id, problem_id=statement.id, round=turn, judge=judge,
                    model=SETUP[f"judge_{judge.lower()}"], mode="fake", status="OK",
                    total=total[judge], evidence_valid=5, evidence_total=5,
                    started_at=now, finished_at=now,
                    scores=[
                        CriterionScore(
                            criterion_id=c.id, score=mark, strengths=[],
                            deductions=[LOST],
                        )
                        for c, mark in zip(rubric.criteria, spread(total[judge], maxima), strict=True)
                    ],
                )  # fmt: skip
                db.add(run)
                runs[judge, turn] = run
                price = Decimal("0.0072") if judge == "A" else Decimal("0.0100")
                db.add(LlmUsage(
                    hackathon_id=hackathon.id, submission_id=project.id, round=turn, judge=judge,
                    attempt=1, model=run.model, mode="fake", result="OK", input_tokens=60_000,
                    output_tokens=3_000, milliseconds=rng.randint(9_000, 30_000), cost_usd=price,
                    at=now - timedelta(days=number % 9),
                ))  # fmt: skip
        db.flush()
        for turn in range(1, rounds + 1):
            auto, last = kind == "AUTO_FINALISED", turn == rounds
            db.add(
                Verification(
                    submission_id=project.id, rubric_id=rubric.id, problem_id=statement.id, round=turn,
                    run_a=runs["A", turn].id, run_b=runs["B", turn].id,
                    total_a=total["A"], total_b=total["B"], gap=gap,
                    outcome="FINAL" if auto else "REVIEW" if last else "ROUND_2",
                    reasons=["SCORE_GAP"] if last and not auto else [],
                    final_score=max(total.values()) if auto else None,
                )
            )  # fmt: skip
        if kind == "MANUALLY_FINALISED":
            final = min(total.values()) + 2
            db.add(
                ManualReview(
                    submission_id=project.id, rubric_id=rubric.id, problem_id=statement.id, version=1, reviewer_id=admin,
                    started_from="EMPTY", final_score=final,
                    justification="PRIVATE-REVIEWER-NOTE made up for a test.",
                    items=[ManualReviewCriterion(criterion_id=c.id, mark=mark, reason="Made up.")
                           for c, mark in zip(rubric.criteria, spread(final, maxima), strict=True)],
                )
            )  # fmt: skip
    db.commit()
    return hackathon.id


if __name__ == "__main__":
    from app.core.config import get_core_settings
    from app.core.database import session_factory

    if get_core_settings().is_production:
        sys.exit("This makes made-up data, so it does not run in production.")
    with session_factory()() as session:
        owner = session.scalars(select(User.id).where(User.role == Role.ADMIN).limit(1)).one()
        print(seed(session, owner))
