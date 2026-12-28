"""One list of teams with their results. The dashboard, the results page, the leaderboard and the
CSV file are all made from it, so their numbers cannot differ.

What a Viewer may not know is removed first. Counting, sorting and filtering happen afterwards,
so even the order of the rows gives nothing away.
"""

from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field, replace
from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import (
    Hackathon,
    HackathonStatus,
    Job,
    JobState,
    ManualReview,
    ModelRun,
    ProblemVersion,
    Rubric,
    RubricStatus,
    Submission,
    SubmissionStatus,
    Verification,
)
from app.services.scores import final_scores

S = SubmissionStatus
SCORED = (S.AUTO_FINALISED, S.MANUALLY_FINALISED, S.PUBLISHED)
# The project cannot move on from these by itself, so a failed job matters.
WORKING = (S.UPLOADED, S.PACKED, S.QUEUED, S.EVALUATING, S.VERIFYING)
FAILED = "FAILED"


class ShownStatus(StrEnum):
    """The status of the project, or FAILED when its newest job failed.

    NOT_RANKED is what a Viewer sees for a disqualified team. A team is disqualified only as a
    copy, so the real word would tell a Viewer the result of the plagiarism check.
    """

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
    FAILED = "FAILED"
    NOT_RANKED = "NOT_RANKED"


# What a Viewer sees instead.
PUBLIC_STATUS = {S.ON_HOLD: ShownStatus.QUEUED, S.DISQUALIFIED: ShownStatus.NOT_RANKED}


@dataclass(frozen=True)
class Row:
    """One team: the upload that counts, or the newest one while an Admin still has to choose."""

    id: UUID
    team_name: str
    team_key: str
    real_status: str
    failed: bool
    uploaded_at: datetime
    score: Decimal | None = None
    rank: int | None = None
    judge_a: Decimal | None = None
    judge_b: Decimal | None = None
    gap: Decimal | None = None
    round: int | None = None
    by_person: bool = False
    reasons: tuple[str, ...] = ()
    runs: tuple[UUID, ...] = ()

    @property
    def status(self) -> str:
        return FAILED if self.failed and self.real_status in WORKING else self.real_status


@dataclass(frozen=True)
class Results:
    rows: list[Row]
    rubric_id: UUID | None
    rubric_version: int | None
    provisional: bool
    test_mode: bool

    def counts(self) -> dict[str, int]:
        return Counter(row.status for row in self.rows)


def _teams(db: Session, hackathon_id: UUID) -> list[Any]:
    rows = db.execute(
        select(
            Submission.id,
            Submission.team_name,
            Submission.team_key,
            Submission.is_kept,
            Submission.status,
            Submission.uploaded_at,
            Submission.flags,
        )
        .where(Submission.hackathon_id == hackathon_id, Submission.is_kept.is_not(False))
        .order_by(Submission.team_key, Submission.version)
    )
    # The newest version comes last and wins. A kept version has no other one beside it.
    return list({row.team_key: row for row in rows}.values())


def _rank(rows: list[Row]) -> list[Row]:
    """Equal scores share a rank, and the next rank is skipped: 1, 2, 2, 4."""
    scores = sorted((r.score for r in rows if r.score is not None), reverse=True)
    first = {score: place for place, score in reversed(list(enumerate(scores, 1)))}
    return [replace(r, rank=first[r.score]) if r.score is not None else r for r in rows]


def load(db: Session, hackathon: Hackathon) -> Results:
    teams = _teams(db, hackathon.id)
    in_hackathon = select(Submission.id).where(Submission.hackathon_id == hackathon.id)
    newest = (
        select(func.max(Job.id))
        .where(Job.hackathon_id == hackathon.id, Job.submission_id.is_not(None))
        .group_by(Job.submission_id)
    )
    failed = set(
        db.scalars(
            select(Job.submission_id).where(Job.id.in_(newest), Job.state == JobState.FAILED)
        )
    )
    last: dict[UUID, Any] = {}
    for check in db.execute(
        select(
            Verification.submission_id, Verification.rubric_id, Verification.problem_id,
            Verification.round,
            Verification.total_a, Verification.total_b, Verification.gap, Verification.reasons,
            Verification.run_a, Verification.run_b,
        )
        .where(Verification.submission_id.in_(in_hackathon), Verification.superseded_at.is_(None))
        .order_by(Verification.round)
    ):  # fmt: skip
        last[check.submission_id] = check
    person: dict[UUID, tuple[UUID, UUID]] = {}
    for review in db.execute(
        select(ManualReview.submission_id, ManualReview.rubric_id, ManualReview.problem_id).where(
            ManualReview.submission_id.in_(in_hackathon), ManualReview.superseded_at.is_(None)
        )
    ):
        person[review.submission_id] = (review.rubric_id, review.problem_id)
    scores = final_scores(db, [t.id for t in teams if t.status in SCORED])
    made_with = {k: (c.rubric_id, c.problem_id) for k, c in last.items()} | person
    statement = db.scalar(
        select(ProblemVersion.id).where(
            ProblemVersion.hackathon_id == hackathon.id, ProblemVersion.is_current
        )
    )
    rubrics = {
        r.id: r
        for r in db.execute(
            select(Rubric.id, Rubric.version, Rubric.status).where(
                Rubric.hackathon_id == hackathon.id
            )
        )
    }
    # One rubric version: the active one, or the newest that was used when none is active.
    # And one version of the problem statement: the current one.
    used = {made_with[key][0] for key in scores}
    board = next((r for r in rubrics.values() if r.status == RubricStatus.ACTIVE), None) or max(
        (rubrics[key] for key in used), key=lambda r: r.version, default=None
    )
    rows = []
    for team in teams:
        row = Row(
            id=team.id, team_name=team.team_name, team_key=team.team_key,
            real_status=team.status, failed=team.id in failed, uploaded_at=team.uploaded_at,
            reasons=tuple(team.flags) if team.status == S.NEEDS_REVIEW else (),
        )  # fmt: skip
        same_versions = board is not None and made_with.get(team.id) == (board.id, statement)
        found = last.get(team.id)
        if found and same_versions:
            row = replace(
                row, judge_a=found.total_a, judge_b=found.total_b, gap=found.gap,
                round=found.round, reasons=tuple(found.reasons), runs=(found.run_a, found.run_b),
            )  # fmt: skip
        if same_versions and team.id in scores:
            row = replace(row, score=scores[team.id], by_person=team.id in person)
        rows.append(row)
    test_mode = db.scalar(
        select(ModelRun.id)
        .where(
            ModelRun.submission_id.in_(in_hackathon),
            ModelRun.superseded_at.is_(None),
            ModelRun.mode != "live",
        )
        .limit(1)
    )
    return Results(
        rows=_rank(rows),
        rubric_id=board.id if board else None,
        rubric_version=board.version if board else None,
        provisional=hackathon.status != HackathonStatus.PUBLISHED,
        test_mode=test_mode is not None,
    )


def for_viewer(results: Results) -> Results:
    """No judges, reasons, failures or decisions about copies. A held project looks like any other
    waiting project, and a disqualified one is only "not ranked".
    Scores and ranks only after publishing."""
    rows = [
        Row(
            id=r.id,
            team_name=r.team_name,
            team_key=r.team_key,
            real_status=PUBLIC_STATUS.get(S(r.real_status), r.real_status),
            failed=False,
            uploaded_at=r.uploaded_at,
            score=None if results.provisional else r.score,
            rank=None if results.provisional else r.rank,
        )
        for r in results.rows
    ]
    return replace(results, rows=rows, test_mode=False)


class Sort(StrEnum):
    TEAM = "team"
    STATUS = "status"
    SCORE = "score"
    RANK = "rank"
    JUDGE_A = "judge_a"
    JUDGE_B = "judge_b"
    GAP = "gap"
    UPLOADED = "uploaded"


class Has(StrEnum):
    SCORE = "score"  # A final score: the leaderboard.
    JUDGES = "judges"  # A total from both judges in the last round.


@dataclass(frozen=True)
class Wanted:
    status: ShownStatus | None = None
    search: str = ""
    has: Has | None = None
    score_min: Decimal | None = None
    score_max: Decimal | None = None
    gap_min: Decimal | None = None
    gap_max: Decimal | None = None
    sort: Sort = Sort.TEAM
    descending: bool = field(default=False)


_VALUE: dict[Sort, Callable[[Row], Any]] = {
    Sort.TEAM: lambda r: r.team_key,
    Sort.STATUS: lambda r: list(ShownStatus).index(ShownStatus(r.status)),
    Sort.SCORE: lambda r: r.score,
    Sort.RANK: lambda r: r.rank,
    Sort.JUDGE_A: lambda r: r.judge_a,
    Sort.JUDGE_B: lambda r: r.judge_b,
    Sort.GAP: lambda r: r.gap,
    Sort.UPLOADED: lambda r: r.uploaded_at,
}


def _between(value: Decimal | None, low: Decimal | None, high: Decimal | None) -> bool:
    if low is None and high is None:
        return True
    return value is not None and (low is None or value >= low) and (high is None or value <= high)


def select_rows(rows: Iterable[Row], wanted: Wanted) -> list[Row]:
    found = [
        r
        for r in rows
        if (wanted.status is None or r.status == wanted.status)
        and wanted.search in r.team_key
        and (wanted.has != Has.SCORE or r.score is not None)
        and (wanted.has != Has.JUDGES or r.gap is not None)
        and _between(r.score, wanted.score_min, wanted.score_max)
        and _between(r.gap, wanted.gap_min, wanted.gap_max)
    ]
    value = _VALUE[wanted.sort]
    found.sort(key=lambda r: r.team_key)
    # Rows without a value stay at the end in both directions.
    known = [r for r in found if value(r) is not None]
    known.sort(key=value, reverse=wanted.descending)
    return known + [r for r in found if value(r) is None]
