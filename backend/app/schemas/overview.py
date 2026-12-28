"""Dashboard, results, usage and calibration.

What a Viewer gets has its own classes. They have no field for judges, reasons or matches, so
nothing of that kind can be sent by mistake.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from pydantic import Field

from app.models import JobKind, RunState
from app.schemas.common import Out, Strict
from app.schemas.results import Budget, JudgeOut, LimitOut, PlanOut
from app.services.results import ShownStatus


class ResultPublic(Out):
    id: UUID
    team_name: str
    status: ShownStatus
    uploaded_at: datetime
    # For a Viewer only after publishing.
    score: float | None
    rank: int | None


class ResultRow(ResultPublic):
    judge_a: float | None
    judge_b: float | None
    gap: float | None
    round: int | None
    by_person: bool
    reasons: list[str]


class ResultsPublic(Out):
    items: list[ResultPublic]
    total: int
    page: int
    page_size: int
    # True until the results are published.
    provisional: bool
    rubric_version: int | None


class ResultsOut(ResultsPublic):
    items: list[ResultRow]  # type: ignore[assignment]
    test_mode: bool


class StatusCount(Out):
    status: ShownStatus
    count: int


class DashboardPublic(Out):
    total: int
    statuses: list[StatusCount]
    provisional: bool
    published_at: datetime | None
    rubric_version: int | None
    # For a Viewer only after publishing.
    scores: list[float]


class Point(Out):
    team_name: str
    judge_a: float
    judge_b: float
    gap: float


class CriterionAverageOut(Out):
    name: str
    max_marks: float
    a: float
    b: float


class TaskOut(Out):
    team_name: str | None
    kind: JobKind
    round: int | None
    started_at: datetime | None


class QueueNowOut(Out):
    waiting: int
    paused: bool
    current: TaskOut | None
    next: list[TaskOut]
    finishes_at: datetime | None


class JudgeUsage(Out):
    judge: str
    model: str
    mode: str
    calls: int
    failed: int
    input_tokens: int
    output_tokens: int
    cost: float
    milliseconds: float


class Spending(Out):
    spent_usd: float
    max_budget_usd: float | None
    # 80% or more of the budget is used.
    warning: bool
    paused: str | None
    judges: list[JudgeUsage]


class DashboardOut(DashboardPublic):
    test_mode: bool
    points: list[Point]
    criteria: list[CriterionAverageOut]
    queue: QueueNowOut
    next_review: UUID | None
    # Only for Admins.
    usage: Spending | None


class HackathonUsage(Out):
    id: UUID
    name: str
    is_calibration: bool
    calls: int
    failed: int
    input_tokens: int
    output_tokens: int
    cost: float
    max_budget_usd: float | None
    warning: bool
    paused: str | None


class DayUsage(Out):
    day: date
    judge: str
    calls: int
    input_tokens: int
    output_tokens: int
    cost: float


class UsageLimit(LimitOut):
    warning: bool


class UsageOut(Out):
    # The setting of the server now. Each judge row has the mode it was used in.
    mode: str
    judges_now: list[JudgeOut]
    calls: int
    tokens: int
    cost: float
    judges: list[JudgeUsage]
    hackathons: list[HackathonUsage]
    days: list[DayUsage]
    limits: list[UsageLimit]


HumanScore = Annotated[Decimal, Field(ge=0, le=100, max_digits=4, decimal_places=1)]


class HumanScoreIn(Strict):
    submission_id: UUID
    human_score: HumanScore


class HumanScoresIn(Strict):
    scores: Annotated[list[HumanScoreIn], Field(min_length=1, max_length=200)]


class CalibrationStart(Strict):
    """The number of projects the Admin saw and confirmed."""

    projects: Annotated[int, Field(ge=1)]
    max_budget_usd: Budget | None = None


class SampleOut(Out):
    id: UUID
    team_name: str
    human_score: float | None


class MetricsOut(Out):
    compared: int
    mean_error: float | None
    error_met: bool | None
    within_5: float | None
    within_met: bool | None
    signed_error: float | None
    spearman: float | None
    spearman_met: bool | None


class CalibrationProject(Out):
    team_name: str
    human_score: float
    # One entry for each repeat. None: no usable total, or a person would have to decide.
    final: list[float | None]
    judge_a: list[float | None]
    judge_b: list[float | None]
    reasons: list[str]


class RunOut(Out):
    number: int
    state: RunState
    mode: str
    # Words that must stand beside every number of this run. Empty only for the real judges.
    label: str | None
    judge_a: str
    judge_b: str
    rubric_version: int
    projects: int
    repeat: int
    done: int
    started_at: datetime
    finished_at: datetime | None


class RunReport(Out):
    # The final score of the app, and each judge alone.
    app: MetricsOut
    judge_a: MetricsOut
    judge_b: MetricsOut
    results: int
    without_score: int
    projects: list[CalibrationProject]


class CalibrationOut(Out):
    samples: list[SampleOut]
    blockers: list[str]
    min_projects: int
    repeats: int
    # The most that one run with all repeats can use.
    plan: PlanOut
    spent_usd: float
    max_budget_usd: float | None
    runs: list[RunOut]
    # The chosen run. The report is there only when the run is complete.
    run: RunOut | None
    report: RunReport | None


class FoundHackathon(Out):
    id: UUID
    name: str
    is_calibration: bool


class FoundTeam(Out):
    id: UUID
    team_name: str
    hackathon_id: UUID
    hackathon_name: str
    # For a Viewer the same words as in the list of projects.
    status: ShownStatus


class SearchOut(Out):
    hackathons: list[FoundHackathon]
    hackathons_total: int
    teams: list[FoundTeam]
    teams_total: int


class JudgeSettings(Out):
    """Never add a key here, or the whole address: an address can contain a password."""

    judge: str
    model: str
    server: str
    context: int
    price_in: float
    price_out: float
    tokens_per_minute: int
    tokens_per_day: int


class ScoringSettings(Out):
    second_round: bool
    gap_limit: float
    evidence_percent: int
    project_tokens: int
    problem_tokens: int
    answer_tokens: int
    similar_from: int


class UploadSettings(Out):
    zip_mb: int
    unpacked_mb: int
    ratio: int
    entries: int
    problem_file_mb: int
    problem_files: int
    problem_pages: int
    keep_days: int


class SignInSettings(Out):
    password_length: int
    access_minutes: int
    session_days: int
    login_per_minute: int
    api_per_minute: int
    uploads_per_hour: int
    secure_cookies: bool


class SettingsOut(Out):
    """Only named values. The settings of the server also hold secrets, so never copy them whole."""

    mode: str
    environment: str
    judges: list[JudgeSettings]
    scoring: ScoringSettings
    uploads: UploadSettings
    sign_in: SignInSettings
