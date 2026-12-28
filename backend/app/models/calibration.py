"""Past projects with human scores, and how close the app comes to them."""

from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class RunState(StrEnum):
    RUNNING = "RUNNING"
    DONE = "DONE"
    STOPPED = "STOPPED"


class GoldSample(Base):
    __tablename__ = "gold_samples"
    __table_args__ = (
        CheckConstraint("human_score BETWEEN 0 AND 100", name="ck_gold_samples_score"),
    )

    submission_id: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"), primary_key=True)
    human_score: Mapped[Decimal] = mapped_column(Numeric(5, 1))
    entered_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    entered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CalibrationRun(Base):
    __tablename__ = "calibration_runs"
    __table_args__ = (
        CheckConstraint(
            "state IN ('RUNNING','DONE','STOPPED')", name="ck_calibration_runs_state"
        ),
        CheckConstraint("repeat BETWEEN 1 AND 3", name="ck_calibration_runs_repeat"),
        CheckConstraint("projects >= 10", name="ck_calibration_runs_projects"),
        UniqueConstraint("hackathon_id", "number", name="uq_calibration_runs_number"),
        Index(
            "uq_calibration_runs_running", "hackathon_id", unique=True,
            postgresql_where=text("state = 'RUNNING'"),
        ),
    )  # fmt: skip

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    hackathon_id: Mapped[UUID] = mapped_column(ForeignKey("hackathons.id"))
    number: Mapped[int] = mapped_column(Integer)
    rubric_id: Mapped[UUID] = mapped_column(ForeignKey("rubrics.id"), index=True)
    mode: Mapped[str] = mapped_column(String(8))
    judge_a: Mapped[str] = mapped_column(String(200))
    judge_b: Mapped[str] = mapped_column(String(200))
    projects: Mapped[int] = mapped_column(Integer)
    repeat: Mapped[int] = mapped_column(SmallInteger)
    state: Mapped[str] = mapped_column(String(8))
    started_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CalibrationResult(Base):
    """One project in one repeat. It has its own copy of the human score."""

    __tablename__ = "calibration_results"
    __table_args__ = (
        CheckConstraint(
            "final_score IS NULL OR final_score = GREATEST(total_a, total_b)",
            name="ck_calibration_results_final",
        ),
        UniqueConstraint("run_id", "submission_id", "repeat", name="uq_calibration_results_once"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    run_id: Mapped[UUID] = mapped_column(ForeignKey("calibration_runs.id"))
    submission_id: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"), index=True)
    repeat: Mapped[int] = mapped_column(SmallInteger)
    human_score: Mapped[Decimal] = mapped_column(Numeric(5, 1))
    total_a: Mapped[Decimal | None] = mapped_column(Numeric(5, 1))
    total_b: Mapped[Decimal | None] = mapped_column(Numeric(5, 1))
    # Empty when a person would have to decide.
    final_score: Mapped[Decimal | None] = mapped_column(Numeric(5, 1))
    reasons: Mapped[list[str]] = mapped_column(ARRAY(String(32)))
