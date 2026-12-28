from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field

from app.models import FileKind, FileState
from app.schemas.common import Out, Strict
from app.schemas.projects import Files, Problem, Reason
from app.schemas.results import PlanOut


class ProblemCheckIn(Strict):
    text: Annotated[str, Field(max_length=300_000)]
    hackathon_id: UUID | None = None


class ProblemCheckOut(Out):
    tokens: int
    limit: int
    # Only when a change means that projects have to be evaluated again.
    plan: PlanOut | None = None


class ProblemIn(Strict):
    text: Problem
    # The documents this text was made from, in order.
    files: Files = Field(default_factory=list)
    # An uploaded ZIP whose code files become the starter code.
    starter_from: UUID | None = None
    # New starter code after the check means that all projects are compared again.
    compare_again: bool = False
    # The Admin has read the text. There is no other way to save it.
    confirmed: Literal[True]
    # Needed only after the evaluation has started.
    projects: Annotated[int, Field(ge=0)] | None = None
    reason: Reason | None = None


class SkippedFile(Out):
    path: str
    reason: str


class PartOut(Out):
    id: UUID
    name: str
    kind: FileKind
    size_bytes: int
    state: FileState
    problem: str | None
    notes: list[str]
    text: str | None
    # Only for a CSV: the text with 0, 5 or 20 rows, and how many rows the file has.
    rows: dict[str, str] | None
    row_count: int | None


class ProblemFileOut(PartOut):
    # Only for a ZIP.
    parts: list[PartOut] = Field(default_factory=list)
    skipped: list[SkippedFile] = Field(default_factory=list)
    skipped_total: int = 0
    code: list[str] = Field(default_factory=list)
    code_total: int = 0


class OriginalFile(Out):
    id: UUID
    name: str
    kind: FileKind
    size_bytes: int
    notes: list[str]


class VersionOut(Out):
    version: int
    saved_by: str
    saved_at: datetime
    reason: str | None
    used: bool
    is_current: bool
    text: str
    files: list[OriginalFile]


class ProblemPublic(Out):
    """For every member of the hackathon."""

    version: int
    text: str
    saved_at: datetime
    files: list[OriginalFile]


class ProblemOut(ProblemPublic):
    """For Admins and Reviewers."""

    tokens: int | None
    limit: int
    versions: list[VersionOut]


class FilePreview(Out):
    name: str
    notes: list[str]
    text: str


class StarterOut(Out):
    file_name: str | None
    # NONE, PROCESSING, READY or FAILED
    state: str
    problem: str | None
    text: str | None
