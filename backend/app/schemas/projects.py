from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import AfterValidator, Field, StringConstraints

from app.models import Decision, JobKind, JobState, Role, RubricStatus, SubmissionStatus
from app.schemas.access import HackathonDetail
from app.schemas.common import Out, Strict
from app.services.results import ShownStatus


def _no_control(value: str) -> str:
    if any(ord(c) < 32 and c not in "\n\t" for c in value.replace("\r\n", "\n")):
        raise ValueError("Remove the hidden characters.")
    return value.replace("\r\n", "\n")


def long_text(maximum: int, minimum: int = 0) -> Any:
    return Annotated[
        str,
        StringConstraints(min_length=minimum, max_length=maximum, strip_whitespace=True),
        AfterValidator(_no_control),
    ]


LineText = Annotated[str, StringConstraints(max_length=120, pattern=r"^[^\x00-\x1f\x7f]*$")]
HackathonName = Annotated[
    str, StringConstraints(min_length=1, max_length=200, pattern=r"^[^\x00-\x1f\x7f]+$")
]
# The real limit is in tokens. This one only keeps requests small.
Problem = long_text(300_000, 1)
Files = Annotated[list[UUID], Field(max_length=50)]
Guide = long_text(2_000)
Reason = long_text(4_000, 30)
Threshold = Annotated[int, Field(ge=10, le=100)]
Marks = Annotated[Decimal, Field(gt=0, le=100, max_digits=4, decimal_places=1)]


class HackathonCreate(Strict):
    name: HackathonName
    problem_statement: Problem  # type: ignore[valid-type]
    # The documents this text was made from, in order.
    files: Files = Field(default_factory=list)
    # An uploaded ZIP whose code files become the starter code.
    starter_from: UUID | None = None
    # The Admin has read the text. There is no other way to save it.
    confirmed: Literal[True]
    is_calibration: bool = False


class HackathonUpdate(Strict):
    name: HackathonName | None = None
    similarity_threshold: Threshold | None = None


class HackathonSetup(HackathonDetail):
    closed_at: datetime | None
    similarity_threshold: int
    starter_file_name: str | None
    # NONE, PROCESSING, READY or FAILED
    starter_state: str = "NONE"
    starter_problem: str | None = None
    checked: bool = False


class MemberOut(Out):
    id: UUID
    name: str
    email: str
    role: Role
    is_active: bool


class CriterionIn(Strict):
    name: LineText = ""
    description: Guide = ""  # type: ignore[valid-type]
    max_marks: Marks
    low: Guide = ""  # type: ignore[valid-type]
    medium: Guide = ""  # type: ignore[valid-type]
    high: Guide = ""  # type: ignore[valid-type]


class RubricIn(Strict):
    criteria: Annotated[list[CriterionIn], Field(max_length=50)]


class RubricCreate(Strict):
    """Start empty, or from any rubric. The copy is independent."""

    copy_from: UUID | None = None


class RubricActivate(Strict):
    """Needed only when projects were already evaluated with another version."""

    projects: Annotated[int, Field(ge=0)] | None = None
    reason: Reason | None = None  # type: ignore[valid-type]


class CriterionOut(Out):
    id: UUID
    name: str
    description: str
    max_marks: float
    low: str
    medium: str
    high: str


class RubricOut(Out):
    id: UUID
    version: int
    status: RubricStatus
    created_at: datetime
    updated_at: datetime
    used: bool
    total: float
    # Why it cannot be activated. Empty when it can.
    problems: list[str]
    criteria: list[CriterionOut]


class SubmissionPublic(Out):
    """What a Viewer gets. Held projects look like any other waiting project."""

    id: UUID
    team_name: str
    status: ShownStatus
    uploaded_at: datetime
    # For a Viewer only after publishing.
    score: float | None = None


class SubmissionOut(SubmissionPublic):
    version: int
    is_kept: bool | None
    file_name: str
    size_bytes: int
    is_late: bool
    flags: list[str]
    problem: str | None
    job_state: JobState | None = None
    job_error: str | None = None


class DecisionOut(Out):
    decision: Decision
    reason: str
    decided_by: str
    decided_at: datetime


class SubmissionDetail(SubmissionOut):
    zip_sha256: str
    text_sha256: str | None = None
    tokens: int | None = None
    token_limit: int
    details: dict[str, Any] | None = None
    versions: list[SubmissionOut]
    decisions: list[DecisionOut]
    files_deleted_at: datetime | None = None


class DecisionIn(Strict):
    decision: Decision
    reason: Reason  # type: ignore[valid-type]
    # The matches the Admin was looking at. Refused if there are newer ones.
    match_ids: Annotated[list[UUID], Field(min_length=1, max_length=1000)]


class MatchSide(Out):
    id: UUID
    team_name: str
    version: int
    is_kept: bool | None
    file_name: str
    status: SubmissionStatus
    uploaded_at: datetime
    open_match_ids: list[UUID]
    decisions: list[DecisionOut]


class MatchOut(Out):
    id: UUID
    reason: str
    similarity: float
    created_at: datetime
    a: MatchSide
    b: MatchSide


class Region(Out):
    file_a: str
    file_b: str
    shared: int
    lines_a: list[list[int]]
    lines_b: list[list[int]]


class MatchCode(Out):
    regions: list[Region]
    # The two files of the chosen region.
    code_a: list[str]
    code_b: list[str]
    files_deleted_at: datetime | None = None


class CheckOut(Out):
    finished_at: datetime
    threshold: int
    projects: int
    pairs: int
    new_matches: int


class SimilarSide(Out):
    id: UUID
    team_name: str
    status: SubmissionStatus


class SimilarOut(Out):
    id: UUID
    similarity: float
    a: SimilarSide
    b: SimilarSide


class PlagiarismOut(Out):
    last_check: CheckOut | None
    matches: list[MatchOut]
    # A little below the limit. For information only: not on hold, and evaluated as usual.
    similar: list[SimilarOut]
    similar_from: int


class JobOut(Out):
    id: int
    kind: JobKind
    round: int | None
    state: JobState
    attempts: int
    error: str | None
    team_name: str | None
    submission_id: UUID | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


class QueueOut(Out):
    paused: bool
    worker_online: bool
    waiting: int
    running: int
    failed: int
    done: int
    # Projects by status, only the kept versions.
    projects: dict[str, int]
    undecided_teams: int
    # Why evaluation cannot start yet. Empty when every check is passed.
    blockers: list[str]
    jobs: list[JobOut]
