"""The gate in front of the LLM judges.

Nothing reaches a judge except through release(). It reads the database at the moment of
the call and does not rely on the project's status alone.
"""

from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.orm import Session

from app.models import (
    Decision,
    Hackathon,
    HackathonStatus,
    JobKind,
    PackedFile,
    PlagiarismDecision,
    PlagiarismMatch,
    ProblemVersion,
    Rubric,
    RubricStatus,
    Submission,
    SubmissionStatus,
)
from app.services import jobs


class NotReleased(Exception):
    """This project must not be sent to a judge. The message says why."""


@dataclass(frozen=True)
class JudgeCriterion:
    name: str
    description: str
    max_marks: Decimal
    low: str
    medium: str
    high: str


@dataclass(frozen=True)
class JudgeInput:
    """Everything a judge may see. No team name, other project, score or earlier result."""

    rubric_id: UUID
    problem_id: UUID
    problem_statement: str
    criteria: tuple[JudgeCriterion, ...]
    packed_text: str


def _count(db: Session, *where: ColumnElement[bool]) -> int:
    return db.scalar(select(func.count()).select_from(Submission).where(*where)) or 0


def _many(count: int, one: str, more: str) -> str:
    return f"1 {one}" if count == 1 else f"{count} {more}"


def blockers(db: Session, hackathon: Hackathon) -> list[str]:
    """Why evaluation cannot start yet, in plain words. Empty when it can."""
    here = Submission.hackathon_id == hackathon.id
    found = []
    if hackathon.status != HackathonStatus.CLOSED:
        found.append(
            "The results are published."
            if hackathon.status == HackathonStatus.PUBLISHED
            else "Submissions are not closed."
        )
    undecided = (
        db.scalar(
            select(func.count(func.distinct(Submission.team_key))).where(
                here, Submission.is_kept.is_(None)
            )
        )
        or 0
    )
    if undecided:
        found.append(
            _many(undecided, "team has", "teams have") + " several uploads. Choose which to keep."
        )
    if unpacked := _count(db, here, Submission.is_kept.is_(True), Submission.status == "UPLOADED"):
        found.append(_many(unpacked, "project is", "projects are") + " not packed yet.")
    if unchecked := _count(db, here, Submission.is_kept.is_(True), Submission.status == "PACKED"):
        found.append(
            _many(unchecked, "project is", "projects are") + " not checked for copies yet."
        )
    if any(jobs.unfinished(db, hackathon.id, kind) for kind in (JobKind.STARTER, JobKind.CHECK)):
        found.append("The check for copies is not finished.")
    if not _count(db, here):
        found.append("There are no projects.")
    if active_rubric(db, hackathon.id) is None:
        found.append("There is no active rubric.")
    return found


def active_rubric(db: Session, hackathon_id: UUID) -> Rubric | None:
    return db.scalar(
        select(Rubric).where(
            Rubric.hackathon_id == hackathon_id, Rubric.status == RubricStatus.ACTIVE
        )
    )


def open_matches(db: Session, submission_id: UUID) -> list[PlagiarismMatch]:
    """Matches of this project that no Admin has cleared for it."""
    cleared = {
        match_id
        for ids in db.scalars(
            select(PlagiarismDecision.match_ids).where(
                PlagiarismDecision.submission_id == submission_id,
                PlagiarismDecision.decision == Decision.CLEAR,
            )
        )
        for match_id in ids
    }
    matches = db.scalars(
        select(PlagiarismMatch).where(
            PlagiarismMatch.superseded_at.is_(None),
            or_(
                PlagiarismMatch.submission_a == submission_id,
                PlagiarismMatch.submission_b == submission_id,
            ),
        )
    )
    return [match for match in matches if match.id not in cleared]


def release(db: Session, submission_id: UUID) -> JudgeInput:
    """Return what the judges may see, or refuse."""
    submission = db.get(Submission, submission_id, populate_existing=True)
    if submission is None:
        raise NotReleased("There is no such project.")
    hackathon = db.get_one(Hackathon, submission.hackathon_id, populate_existing=True)
    if submission.is_kept is not True:
        raise NotReleased("This upload is not the version the Admin chose to keep.")
    if submission.status not in (SubmissionStatus.QUEUED, SubmissionStatus.EVALUATING):
        raise NotReleased(f"The project has the status {submission.status}.")
    if submission.checked_at is None:
        raise NotReleased("The project was not checked for copies.")
    if db.scalar(
        select(PlagiarismDecision.id).where(
            PlagiarismDecision.submission_id == submission_id,
            PlagiarismDecision.decision == Decision.DISQUALIFY,
        )
    ):
        raise NotReleased("The project was disqualified.")
    if open_matches(db, submission_id):
        raise NotReleased("The project matches another one and no Admin has cleared it.")
    if reasons := blockers(db, hackathon):
        raise NotReleased(" ".join(reasons))
    rubric = active_rubric(db, hackathon.id)
    text = db.scalar(select(PackedFile.text).where(PackedFile.submission_id == submission_id))
    problem = db.scalars(
        select(ProblemVersion).where(
            ProblemVersion.hackathon_id == hackathon.id, ProblemVersion.is_current
        )
    ).one()
    if rubric is None or text is None:
        raise NotReleased("The rubric or the packed project is missing.")
    return JudgeInput(
        rubric_id=rubric.id,
        problem_id=problem.id,
        problem_statement=problem.text,
        criteria=tuple(
            JudgeCriterion(c.name, c.description, c.max_marks, c.low, c.medium, c.high)
            for c in rubric.criteria
        ),
        packed_text=text,
    )
