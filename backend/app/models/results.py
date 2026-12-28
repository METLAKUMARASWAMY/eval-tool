"""What the judges answered and what the scoring rules made of it.

The app's database user can add rows and mark them as superseded. It cannot change a mark.
"""

from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class RunStatus(StrEnum):
    OK = "OK"
    MODEL_FAILED = "MODEL_FAILED"
    INVALID_OUTPUT = "INVALID_OUTPUT"


class Outcome(StrEnum):
    FINAL = "FINAL"
    ROUND_2 = "ROUND_2"
    REVIEW = "REVIEW"


class ModelRun(Base):
    """One judge marking one project in one round."""

    __tablename__ = "model_runs"
    __table_args__ = (
        CheckConstraint("judge IN ('A','B')", name="ck_model_runs_judge"),
        CheckConstraint("round IN (1,2)", name="ck_model_runs_round"),
        CheckConstraint(
            "status IN ('OK','MODEL_FAILED','INVALID_OUTPUT')", name="ck_model_runs_status"
        ),
        CheckConstraint(
            "(status = 'OK') = (total IS NOT NULL) AND total BETWEEN 0 AND 100",
            name="ck_model_runs_total",
        ),
        Index(
            "uq_model_runs_current", "submission_id", "round", "judge", unique=True,
            postgresql_where=text("superseded_at IS NULL"),
        ),
    )  # fmt: skip

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    submission_id: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"))
    rubric_id: Mapped[UUID] = mapped_column(ForeignKey("rubrics.id"), index=True)
    problem_id: Mapped[UUID] = mapped_column(ForeignKey("problem_versions.id"), index=True)
    round: Mapped[int] = mapped_column(SmallInteger)
    judge: Mapped[str] = mapped_column(String(1))
    model: Mapped[str] = mapped_column(String(200))
    mode: Mapped[str] = mapped_column(String(8))
    status: Mapped[str] = mapped_column(String(16))
    problem: Mapped[str | None] = mapped_column(Text)
    total: Mapped[Decimal | None] = mapped_column(Numeric(5, 1))
    overall_feedback: Mapped[str | None] = mapped_column(Text)
    confidence: Mapped[Decimal | None] = mapped_column(Numeric(4, 3))
    evidence_valid: Mapped[int] = mapped_column(Integer, default=0)
    evidence_total: Mapped[int] = mapped_column(Integer, default=0)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    superseded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    scores: Mapped[list["CriterionScore"]] = relationship(lazy="selectin")


class CriterionScore(Base):
    __tablename__ = "criterion_scores"
    __table_args__ = (
        CheckConstraint("score BETWEEN 0 AND 100", name="ck_criterion_scores_score"),
        UniqueConstraint("run_id", "criterion_id", name="uq_criterion_scores_once"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    run_id: Mapped[UUID] = mapped_column(ForeignKey("model_runs.id"))
    criterion_id: Mapped[UUID] = mapped_column(ForeignKey("rubric_criteria.id"), index=True)
    score: Mapped[Decimal] = mapped_column(Numeric(5, 1))
    # Each entry has its evidence, and whether that evidence was found in the packed project.
    strengths: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    deductions: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)


class Verification(Base):
    """The scoring rules applied to one round, after both judges have finished."""

    __tablename__ = "verifications"
    __table_args__ = (
        CheckConstraint("round IN (1,2)", name="ck_verifications_round"),
        CheckConstraint("outcome IN ('FINAL','ROUND_2','REVIEW')", name="ck_verifications_outcome"),
        # The database itself refuses an average, a round 3 and a score for a review.
        CheckConstraint(
            "(outcome = 'FINAL' AND final_score IS NOT NULL AND gap IS NOT NULL AND gap <= 5"
            " AND final_score = GREATEST(total_a, total_b) AND cardinality(reasons) = 0)"
            " OR (outcome <> 'FINAL' AND final_score IS NULL)",
            name="ck_verifications_score",
        ),
        CheckConstraint("outcome <> 'ROUND_2' OR round = 1", name="ck_verifications_two_rounds"),
        Index(
            "uq_verifications_current", "submission_id", "round", unique=True,
            postgresql_where=text("superseded_at IS NULL"),
        ),
    )  # fmt: skip

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    submission_id: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"))
    rubric_id: Mapped[UUID] = mapped_column(ForeignKey("rubrics.id"), index=True)
    problem_id: Mapped[UUID] = mapped_column(ForeignKey("problem_versions.id"), index=True)
    round: Mapped[int] = mapped_column(SmallInteger)
    run_a: Mapped[UUID] = mapped_column(ForeignKey("model_runs.id"))
    run_b: Mapped[UUID] = mapped_column(ForeignKey("model_runs.id"))
    total_a: Mapped[Decimal | None] = mapped_column(Numeric(5, 1))
    total_b: Mapped[Decimal | None] = mapped_column(Numeric(5, 1))
    gap: Mapped[Decimal | None] = mapped_column(Numeric(5, 1))
    outcome: Mapped[str] = mapped_column(String(8))
    reasons: Mapped[list[str]] = mapped_column(ARRAY(String(32)))
    final_score: Mapped[Decimal | None] = mapped_column(Numeric(5, 1))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    superseded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class LlmUsage(Base):
    """One row for each request to a judge, also for failed ones."""

    __tablename__ = "llm_usage"
    __table_args__ = (
        Index("ix_llm_usage_limits", "judge", "at"),
        Index("ix_llm_usage_hackathon", "hackathon_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )
    hackathon_id: Mapped[UUID] = mapped_column(ForeignKey("hackathons.id"))
    submission_id: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"), index=True)
    round: Mapped[int] = mapped_column(SmallInteger)
    judge: Mapped[str] = mapped_column(String(1))
    attempt: Mapped[int] = mapped_column(SmallInteger)
    model: Mapped[str] = mapped_column(String(200))
    mode: Mapped[str] = mapped_column(String(8))
    result: Mapped[str] = mapped_column(String(32))
    input_tokens: Mapped[int] = mapped_column(Integer)
    output_tokens: Mapped[int] = mapped_column(Integer)
    milliseconds: Mapped[int] = mapped_column(Integer)
    cost_usd: Mapped[Decimal] = mapped_column(Numeric(12, 6))
