"""The problem statement of a hackathon: the saved text, its versions and its original files."""

from datetime import datetime
from enum import StrEnum
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class FileKind(StrEnum):
    PDF = "PDF"
    DOCX = "DOCX"
    TXT = "TXT"
    MD = "MD"
    CSV = "CSV"
    ZIP = "ZIP"
    # Made by us: the code files of an uploaded ZIP, in a ZIP of their own.
    STARTER = "STARTER"


DOCUMENTS = (FileKind.PDF, FileKind.DOCX, FileKind.TXT, FileKind.MD, FileKind.CSV)


class FileState(StrEnum):
    WAITING = "WAITING"
    READING = "READING"
    READY = "READY"
    FAILED = "FAILED"


class ProblemVersion(Base):
    """Exactly the text that both judges get. Once used, a database trigger keeps it as it is."""

    __tablename__ = "problem_versions"
    __table_args__ = (
        CheckConstraint("btrim(text) <> ''", name="ck_problem_versions_text"),
        UniqueConstraint("hackathon_id", "version", name="uq_problem_versions_version"),
        Index(
            "uq_problem_versions_current", "hackathon_id", unique=True,
            postgresql_where=text("is_current"),
        ),
    )  # fmt: skip

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    hackathon_id: Mapped[UUID] = mapped_column(ForeignKey("hackathons.id"))
    version: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
    tokens: Mapped[int | None] = mapped_column(Integer)
    is_current: Mapped[bool] = mapped_column(Boolean, default=True)
    reason: Mapped[str | None] = mapped_column(Text)
    saved_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    saved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ProblemFile(Base):
    """An uploaded file, or one document or the starter code from an uploaded ZIP.

    It never becomes a project of a team. Files that are not part of a saved problem statement
    are deleted after a day.
    """

    __tablename__ = "problem_files"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('PDF','DOCX','TXT','MD','CSV','ZIP','STARTER')", name="ck_problem_files_kind"
        ),
        CheckConstraint(
            "state IN ('WAITING','READING','READY','FAILED')", name="ck_problem_files_state"
        ),
        CheckConstraint(
            "kind <> 'STARTER' OR parent_id IS NOT NULL", name="ck_problem_files_starter"
        ),
        UniqueConstraint("stored_name", name="uq_problem_files_stored_name"),
        Index("ix_problem_files_waiting", "created_at", postgresql_where=text("state = 'WAITING'")),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    uploaded_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    parent_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("problem_files.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(1000))
    kind: Mapped[str] = mapped_column(String(8))
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(String(64))
    stored_name: Mapped[str] = mapped_column(String(64))
    state: Mapped[str] = mapped_column(String(8), default=FileState.WAITING)
    attempts: Mapped[int] = mapped_column(SmallInteger, default=0, server_default=text("0"))
    problem: Mapped[str | None] = mapped_column(Text)
    text: Mapped[str | None] = mapped_column(Text, deferred=True)
    # What the Admin has to know, for example that a table was shortened.
    notes: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list, server_default="{}")
    # For a ZIP: the skipped files with reasons, and the code files.
    # For a CSV: its text with 0, 5 and 20 rows, and the number of rows.
    listing: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    @property
    def rows(self) -> dict[str, str] | None:
        return (self.listing or {}).get("rows")

    @property
    def row_count(self) -> int | None:
        return (self.listing or {}).get("row_count")


class ProblemVersionFile(Base):
    __tablename__ = "problem_version_files"

    version_id: Mapped[UUID] = mapped_column(ForeignKey("problem_versions.id"), primary_key=True)
    file_id: Mapped[UUID] = mapped_column(
        ForeignKey("problem_files.id"), primary_key=True, index=True
    )
    position: Mapped[int] = mapped_column(SmallInteger)
