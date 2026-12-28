from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class RubricStatus(StrEnum):
    DRAFT = "DRAFT"
    ACTIVE = "ACTIVE"
    ARCHIVED = "ARCHIVED"


class SubmissionStatus(StrEnum):
    UPLOADED = "UPLOADED"
    PACKED = "PACKED"
    ON_HOLD = "ON_HOLD"
    DISQUALIFIED = "DISQUALIFIED"
    QUEUED = "QUEUED"
    EVALUATING = "EVALUATING"
    VERIFYING = "VERIFYING"
    AUTO_FINALISED = "AUTO_FINALISED"
    NEEDS_REVIEW = "NEEDS_REVIEW"
    MANUALLY_FINALISED = "MANUALLY_FINALISED"
    PUBLISHED = "PUBLISHED"


class JobKind(StrEnum):
    STARTER = "STARTER"
    PACK = "PACK"
    CHECK = "CHECK"
    EVALUATE = "EVALUATE"
    VERIFY = "VERIFY"


class JobState(StrEnum):
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    DONE = "DONE"
    FAILED = "FAILED"


class Decision(StrEnum):
    CLEAR = "CLEAR"
    DISQUALIFY = "DISQUALIFY"


def _one_of(column: str, values: type[StrEnum]) -> str:
    return f"{column} IN ({','.join(repr(v.value) for v in values)})"


class Rubric(Base):
    __tablename__ = "rubrics"
    __table_args__ = (
        CheckConstraint(_one_of("status", RubricStatus), name="ck_rubrics_status"),
        UniqueConstraint("hackathon_id", "version", name="uq_rubrics_version"),
        Index(
            "uq_rubrics_one_active",
            "hackathon_id",
            unique=True,
            postgresql_where=text("status = 'ACTIVE'"),
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    hackathon_id: Mapped[UUID] = mapped_column(ForeignKey("hackathons.id"))
    version: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16), default=RubricStatus.DRAFT)
    created_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Set when the first project is evaluated with it. From then on it never changes.
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    criteria: Mapped[list["RubricCriterion"]] = relationship(
        order_by="RubricCriterion.position",
        cascade="all, delete-orphan",
        passive_deletes=True,
        lazy="selectin",
    )


class RubricCriterion(Base):
    __tablename__ = "rubric_criteria"
    __table_args__ = (
        CheckConstraint("max_marks > 0 AND max_marks <= 100", name="ck_rubric_criteria_marks"),
        Index("ix_rubric_criteria_rubric", "rubric_id", "position"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    rubric_id: Mapped[UUID] = mapped_column(ForeignKey("rubrics.id", ondelete="CASCADE"))
    position: Mapped[int] = mapped_column(SmallInteger)
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text)
    max_marks: Mapped[Decimal] = mapped_column(Numeric(5, 1))
    low: Mapped[str] = mapped_column(Text)
    medium: Mapped[str] = mapped_column(Text)
    high: Mapped[str] = mapped_column(Text)


class Submission(Base):
    __tablename__ = "submissions"
    __table_args__ = (
        CheckConstraint(_one_of("status", SubmissionStatus), name="ck_submissions_status"),
        UniqueConstraint("hackathon_id", "team_key", "version", name="uq_submissions_version"),
        Index(
            "uq_submissions_one_kept",
            "hackathon_id",
            "team_key",
            unique=True,
            postgresql_where=text("is_kept"),
        ),
        Index("ix_submissions_status", "hackathon_id", "status"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    hackathon_id: Mapped[UUID] = mapped_column(ForeignKey("hackathons.id"))
    team_name: Mapped[str] = mapped_column(String(120))
    team_key: Mapped[str] = mapped_column(String(360))
    version: Mapped[int] = mapped_column(Integer)
    # Null: the team has several uploads and an Admin has not chosen one yet.
    is_kept: Mapped[bool | None] = mapped_column(Boolean)
    status: Mapped[str] = mapped_column(String(24), default=SubmissionStatus.UPLOADED)
    flags: Mapped[list[str]] = mapped_column(
        ARRAY(String(32)), default=list, server_default=text("'{}'")
    )
    problem: Mapped[str | None] = mapped_column(Text)
    file_name: Mapped[str] = mapped_column(String(255))
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    zip_sha256: Mapped[str] = mapped_column(String(64))
    stored_name: Mapped[str] = mapped_column(String(64), unique=True)
    is_late: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    uploaded_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    uploaded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class PackedFile(Base):
    __tablename__ = "packed_files"

    submission_id: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"), primary_key=True)
    text: Mapped[str] = mapped_column(Text, deferred=True)
    text_sha256: Mapped[str] = mapped_column(String(64))
    content_sha256: Mapped[str] = mapped_column(String(64))
    tokens_a: Mapped[int] = mapped_column(Integer)
    tokens_b: Mapped[int] = mapped_column(Integer)
    # Files, removals, secrets found (never their values), injection lines and summary.
    details: Mapped[dict[str, Any]] = mapped_column(JSONB, deferred=True)
    fingerprints: Mapped[list[int]] = mapped_column(ARRAY(BigInteger), deferred=True)
    # Compressed JSON: redacted source files and where each fingerprint is. Used to show matches.
    sources: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    packed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Job(Base):
    __tablename__ = "jobs"
    __table_args__ = (
        CheckConstraint(_one_of("kind", JobKind), name="ck_jobs_kind"),
        CheckConstraint(_one_of("state", JobState), name="ck_jobs_state"),
        Index("ix_jobs_next", "run_after", "id", postgresql_where=text("state = 'QUEUED'")),
        Index("ix_jobs_hackathon", "hackathon_id", "id"),
        Index(
            "uq_jobs_one_check_waiting", "hackathon_id", unique=True,
            postgresql_where=text("kind = 'CHECK' AND state = 'QUEUED'"),
        ),
    )  # fmt: skip

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    hackathon_id: Mapped[UUID] = mapped_column(ForeignKey("hackathons.id"))
    submission_id: Mapped[UUID | None] = mapped_column(ForeignKey("submissions.id"), index=True)
    kind: Mapped[str] = mapped_column(String(16))
    round: Mapped[int | None] = mapped_column(SmallInteger)
    state: Mapped[str] = mapped_column(String(16), default=JobState.QUEUED)
    attempts: Mapped[int] = mapped_column(SmallInteger, default=0, server_default=text("0"))
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    run_after: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class JobEvent(Base):
    __tablename__ = "job_events"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    job_id: Mapped[int] = mapped_column(ForeignKey("jobs.id"), index=True)
    event: Mapped[str] = mapped_column(String(16))
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )
    detail: Mapped[str | None] = mapped_column(Text)


class QueueState(Base):
    """One row for the whole app."""

    __tablename__ = "queue_state"
    __table_args__ = (CheckConstraint("id = 1", name="ck_queue_state_one_row"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    paused: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    paused_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    paused_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    worker_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PlagiarismCheck(Base):
    """One run of the duplicate and plagiarism check for a hackathon."""

    __tablename__ = "plagiarism_checks"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    hackathon_id: Mapped[UUID] = mapped_column(ForeignKey("hackathons.id"), index=True)
    finished_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    threshold: Mapped[int] = mapped_column(SmallInteger)
    projects: Mapped[int] = mapped_column(Integer)
    pairs: Mapped[int] = mapped_column(Integer)
    new_matches: Mapped[int] = mapped_column(Integer)
    # The starter code it ignored. When that changes, the check runs again.
    starter_stored_name: Mapped[str | None] = mapped_column(String(64))


class PlagiarismMatch(Base):
    __tablename__ = "plagiarism_matches"
    __table_args__ = (
        CheckConstraint("submission_a < submission_b", name="ck_plagiarism_matches_order"),
        CheckConstraint(
            "reason IN ('DUPLICATE','PLAGIARISM')", name="ck_plagiarism_matches_reason"
        ),
        Index(
            "uq_plagiarism_matches_pair", "submission_a", "submission_b", unique=True,
            postgresql_where=text("superseded_at IS NULL"),
        ),
    )  # fmt: skip

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    hackathon_id: Mapped[UUID] = mapped_column(ForeignKey("hackathons.id"), index=True)
    check_id: Mapped[UUID] = mapped_column(ForeignKey("plagiarism_checks.id"))
    submission_a: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"))
    submission_b: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"), index=True)
    reason: Mapped[str] = mapped_column(String(16))
    similarity: Mapped[Decimal] = mapped_column(Numeric(4, 1))
    regions: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    # Set when its code became starter code. It then holds nobody any more.
    superseded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PlagiarismDecision(Base):
    """Insert-only. Lists the matches the Admin decided on, so a later match needs a new decision."""

    __tablename__ = "plagiarism_decisions"
    __table_args__ = (
        CheckConstraint(_one_of("decision", Decision), name="ck_plagiarism_decisions_decision"),
        CheckConstraint("char_length(reason) >= 30", name="ck_plagiarism_decisions_reason"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    submission_id: Mapped[UUID] = mapped_column(ForeignKey("submissions.id"), index=True)
    decision: Mapped[str] = mapped_column(String(16))
    reason: Mapped[str] = mapped_column(Text)
    match_ids: Mapped[list[UUID]] = mapped_column(ARRAY(Uuid))
    decided_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
