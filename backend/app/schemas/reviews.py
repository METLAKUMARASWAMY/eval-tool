from datetime import datetime
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from pydantic import Field

from app.models import Start, SubmissionStatus, Superseded
from app.schemas.common import Out, Strict
from app.schemas.projects import long_text
from app.schemas.results import CriterionName

Mark = Annotated[Decimal, Field(ge=0, le=100, max_digits=4, decimal_places=1)]


class ReviewItemIn(Strict):
    criterion_id: UUID
    mark: Mark
    reason: long_text(2_000) = ""  # type: ignore[valid-type]


class ReviewIn(Strict):
    """There is no field for the total. The server adds up the marks."""

    started_from: Start
    # What the reviewer was looking at. Refused if there is something newer.
    rubric_version: Annotated[int, Field(ge=1)]
    replaces: Annotated[int, Field(ge=0)] = 0
    items: Annotated[list[ReviewItemIn], Field(min_length=1, max_length=50)]
    justification: long_text(5_000, 30)  # type: ignore[valid-type]


class ReviewItemOut(Out):
    criterion_id: UUID
    mark: float
    start_mark: float | None
    reason: str | None


class ReviewOut(Out):
    version: int
    reviewer: str
    rubric_version: int
    started_from: Start
    final_score: float
    justification: str
    created_at: datetime
    superseded_at: datetime | None
    superseded_why: Superseded | None
    items: list[ReviewItemOut]


class ReviewsOut(Out):
    # Why it cannot be reviewed now. Empty when it can.
    blocked: str | None
    reasons: list[str]
    rubric_version: int | None
    criteria: list[CriterionName]
    # Newest first. Old ones stay.
    reviews: list[ReviewOut]


class QueueItem(Out):
    id: UUID
    team_name: str
    status: SubmissionStatus
    reasons: list[str]
    total_a: float | None
    total_b: float | None
    final_score: float | None
    reviewer: str | None
    reviewed_at: datetime | None


class PublishOut(Out):
    published_at: datetime | None
    # The code of the projects is deleted this many days after publishing.
    keep_files_days: int
    files_deleted_at: datetime | None
    # Why it cannot be published now. Empty when it can.
    blockers: list[str]
    projects: int
    disqualified: int
    test_mode: bool


class PublishIn(Strict):
    """The number of projects the Admin saw and confirmed."""

    projects: Annotated[int, Field(ge=1)]
