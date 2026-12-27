"""The one place that knows the final score of a project."""

from collections.abc import Collection
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ManualReview, Outcome, Verification


def final_scores(db: Session, submission_ids: Collection[UUID]) -> dict[UUID, Decimal]:
    """From the judges when they agreed, or from the newest review by a person."""
    automatic = select(Verification.submission_id, Verification.final_score).where(
        Verification.submission_id.in_(submission_ids),
        Verification.superseded_at.is_(None),
        Verification.outcome == Outcome.FINAL,
    )
    manual = select(ManualReview.submission_id, ManualReview.final_score).where(
        ManualReview.submission_id.in_(submission_ids), ManualReview.superseded_at.is_(None)
    )
    found: dict[UUID, Decimal] = {}
    for query in (automatic, manual):
        for submission_id, score in db.execute(query):
            if score is not None:
                found[submission_id] = score
    return found
