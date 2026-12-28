"""A person gives the final marks.

The server decides everything that counts: which marks were changed, which reasons are missing
and what the total is. The caller holds the lock on the hackathon.
"""

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.models import (
    Hackathon,
    HackathonStatus,
    ManualReview,
    ManualReviewCriterion,
    ProblemVersion,
    ReviewReport,
    Rubric,
    RunStatus,
    Start,
    Submission,
    SubmissionStatus,
    Superseded,
)
from app.reports import facts
from app.schemas.reviews import ReviewIn
from app.services import gate
from app.services.status import move

OPEN = (SubmissionStatus.NEEDS_REVIEW, SubmissionStatus.MANUALLY_FINALISED)


def current_review(db: Session, submission_id: UUID) -> ManualReview | None:
    return db.scalar(
        select(ManualReview).where(
            ManualReview.submission_id == submission_id, ManualReview.superseded_at.is_(None)
        )
    )


def rubric_for(db: Session, submission: Submission) -> Rubric | None:
    """The rubric the judges used. Without judges, the active one."""
    rounds = facts.current_rounds(db, submission.id)
    if rounds:
        return db.get_one(Rubric, rounds[-1].rubric_id)
    return gate.active_rubric(db, submission.hackathon_id)


def why_not(hackathon: Hackathon, submission: Submission, rubric: Rubric | None) -> str | None:
    """Why this project cannot be reviewed now. None when it can."""
    if hackathon.status == HackathonStatus.PUBLISHED:
        return "The results are published, so nothing can change."
    if hackathon.is_calibration:
        return "Projects of a calibration set are not reviewed."
    if submission.status not in OPEN:
        return "This project does not need a review."
    if submission.is_kept is not True:
        return "This upload is not the version the Admin chose to keep."
    if hackathon.status != HackathonStatus.CLOSED:
        return "Submissions are not closed yet."
    if rubric is None:
        return "There is no active rubric."
    return None


def _marks(
    rubric: Rubric, start: dict[UUID, Decimal] | None, body: ReviewIn
) -> list[ManualReviewCriterion]:
    given = {item.criterion_id: item for item in body.items}
    if len(given) != len(body.items) or given.keys() != {c.id for c in rubric.criteria}:
        raise AppError(400, "WRONG_CRITERIA", "Give exactly one mark for each criterion.")
    marks = []
    for c in rubric.criteria:
        item, start_mark = given[c.id], start[c.id] if start is not None else None
        if item.mark > c.max_marks:
            raise AppError(
                400, "MARK_TOO_HIGH", f"{c.name}: the mark can be at most {c.max_marks}."
            )
        same = item.mark == start_mark
        if not same and not item.reason:
            raise AppError(400, "REASON_NEEDED", f"{c.name}: give a reason for this mark.")
        marks.append(
            ManualReviewCriterion(
                criterion_id=c.id,
                mark=item.mark,
                start_mark=start_mark,
                reason=None if same else item.reason,
            )
        )
    return marks


def submit(
    db: Session, hackathon: Hackathon, submission: Submission, reviewer_id: UUID, body: ReviewIn
) -> tuple[ManualReview, ManualReview | None]:
    """Saves a new review and its report. An earlier one is kept and marked as replaced."""
    rubric = rubric_for(db, submission)
    problem = why_not(hackathon, submission, rubric)
    if problem or rubric is None:
        raise AppError(409, "NOT_OPEN_FOR_REVIEW", problem or "There is no active rubric.")
    old = current_review(db, submission.id)
    if rubric.version != body.rubric_version or (old.version if old else 0) != body.replaces:
        raise AppError(
            409,
            "REVIEW_CHANGED",
            "Someone else reviewed this project, or it was marked again, while you were working. "
            "Copy your text, reload the page and look at the newest marks.",
        )
    run = None
    if body.started_from != Start.EMPTY:
        run = facts.last_runs(db, facts.current_rounds(db, submission.id)).get(body.started_from)
        if run is None or run.status != RunStatus.OK:
            raise AppError(
                400, "NO_MARKS", f"Judge {body.started_from} has no marks to start from."
            )
    marks = _marks(rubric, {s.criterion_id: s.score for s in run.scores} if run else None, body)
    if old:
        old.superseded_at, old.superseded_why = datetime.now(UTC), Superseded.CHANGED
        db.flush()  # Only one review per project may count at any moment.
    newest = db.scalar(
        select(func.max(ManualReview.version)).where(ManualReview.submission_id == submission.id)
    )
    statement = db.scalars(
        select(ProblemVersion).where(
            ProblemVersion.hackathon_id == hackathon.id, ProblemVersion.is_current
        )
    ).one()
    statement.used_at = statement.used_at or datetime.now(UTC)
    review = ManualReview(
        submission_id=submission.id,
        rubric_id=rubric.id,
        problem_id=statement.id,
        version=(newest or 0) + 1,
        reviewer_id=reviewer_id,
        started_from=body.started_from,
        run_id=run.id if run else None,
        final_score=sum((m.mark for m in marks), Decimal(0)),
        justification=body.justification,
        items=marks,
    )
    db.add(review)
    db.flush()
    db.refresh(review)
    rubric.used_at = rubric.used_at or datetime.now(UTC)
    if submission.status == SubmissionStatus.NEEDS_REVIEW:
        move(submission, SubmissionStatus.MANUALLY_FINALISED)
    content = facts.of_review(db, submission, rubric, review).model_dump(mode="json")
    db.add(ReviewReport(review_id=review.id, content=content))
    db.flush()
    return review, old
