"""What a person decided about a project, and the report about it.

The app's database user can add rows and mark a review as replaced. It cannot change a mark,
a reason or a report. A trigger refuses a final score that is not the sum of the marks.
"""

from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class Start(StrEnum):
    A = "A"
    B = "B"
    EMPTY = "EMPTY"


class Superseded(StrEnum):
    CHANGED = "CHANGED"  # A reviewer sent a corrected review.
    WITHDRAWN = "WITHDRAWN"  # The project is marked again, for example with a new rubric.


class ManualReview(Base):
    __tablename__ = "manual_reviews"
    __table_args__ = (
        CheckConstraint(
            "(started_from IN ('A','B') AND run_id IS NOT NULL)"
            " OR (started_from = 'EMPTY' AND run_id IS NULL)",
            name="ck_manual_reviews_start",
        ),
        CheckConstraint("final_score BETWEEN 0 AND 100", name="ck_manual_reviews_score"),
        CheckConstraint(
            "char_length(btrim(justification)) >= 30", name="ck_manual_reviews_justification"
        ),
        CheckConstraint(
            "(superseded_at IS NULL) = (superseded_why IS NULL) AND"
            " (superseded_why IS NULL OR superseded_why IN ('CHANGED','WITHDRAWN'))",
            name="ck_manual_reviews_superseded",
        ),
        UniqueConstraint("submission_id", "version", name="uq_manual_reviews_version"),
        Index(
            "uq_manual_reviews_current", "submission_id", unique=True,
            postgresql_where=text("superseded_at IS NULL"),
        ),
    )  # fmt: skip

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    submission_id: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"))
    rubric_id: Mapped[UUID] = mapped_column(ForeignKey("rubrics.id"), index=True)
    problem_id: Mapped[UUID] = mapped_column(ForeignKey("problem_versions.id"), index=True)
    # 1, 2, 3 for one project. Also the version of its report.
    version: Mapped[int] = mapped_column(Integer)
    reviewer_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    started_from: Mapped[str] = mapped_column(String(5))
    run_id: Mapped[UUID | None] = mapped_column(ForeignKey("model_runs.id"))
    final_score: Mapped[Decimal] = mapped_column(Numeric(5, 1))
    justification: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    superseded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    superseded_why: Mapped[str | None] = mapped_column(String(12))
    items: Mapped[list["ManualReviewCriterion"]] = relationship(lazy="selectin")


class ManualReviewCriterion(Base):
    __tablename__ = "manual_review_criteria"
    __table_args__ = (
        CheckConstraint("mark BETWEEN 0 AND 100", name="ck_manual_review_criteria_mark"),
        CheckConstraint(
            "(start_mark IS NOT NULL AND mark = start_mark)"
            " OR (reason IS NOT NULL AND btrim(reason) <> '')",
            name="ck_manual_review_criteria_reason",
        ),
        UniqueConstraint("review_id", "criterion_id", name="uq_manual_review_criteria_once"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    review_id: Mapped[UUID] = mapped_column(ForeignKey("manual_reviews.id"))
    criterion_id: Mapped[UUID] = mapped_column(ForeignKey("rubric_criteria.id"), index=True)
    mark: Mapped[Decimal] = mapped_column(Numeric(5, 1))
    # The mark of the judge the reviewer started from. Empty when they started from nothing.
    start_mark: Mapped[Decimal | None] = mapped_column(Numeric(5, 1))
    reason: Mapped[str | None] = mapped_column(Text)


class ReviewReport(Base):
    """The facts of one report, fixed when the review was sent. TXT and PDF are made from them."""

    __tablename__ = "review_reports"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    review_id: Mapped[UUID] = mapped_column(ForeignKey("manual_reviews.id"))
    content: Mapped[dict[str, Any]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("review_id", name="uq_review_reports_review"),)


class SimilarPair(Base):
    """Two projects a little below the limit. Only for the Admin to look at.

    It is not a match: the gate in front of the judges does not read this table.
    """

    __tablename__ = "similar_pairs"
    __table_args__ = (
        CheckConstraint("submission_a < submission_b", name="ck_similar_pairs_order"),
        UniqueConstraint("check_id", "submission_a", "submission_b", name="uq_similar_pairs_once"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    check_id: Mapped[UUID] = mapped_column(ForeignKey("plagiarism_checks.id"))
    submission_a: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"), index=True)
    submission_b: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"), index=True)
    similarity: Mapped[Decimal] = mapped_column(Numeric(4, 1))
    regions: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
