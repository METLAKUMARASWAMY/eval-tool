"""The only place that changes a project's status."""

from app.core.errors import AppError
from app.models import Submission
from app.models import SubmissionStatus as S

ALLOWED: dict[S, set[S]] = {
    S.UPLOADED: {S.PACKED, S.NEEDS_REVIEW},
    S.PACKED: {S.QUEUED, S.ON_HOLD},
    S.ON_HOLD: {S.QUEUED, S.DISQUALIFIED},
    S.QUEUED: {S.EVALUATING, S.ON_HOLD},
    S.EVALUATING: {S.VERIFYING, S.QUEUED, S.ON_HOLD},
    S.VERIFYING: {S.EVALUATING, S.QUEUED, S.AUTO_FINALISED, S.NEEDS_REVIEW, S.ON_HOLD},
    S.AUTO_FINALISED: {S.PUBLISHED, S.QUEUED, S.ON_HOLD},
    S.NEEDS_REVIEW: {S.MANUALLY_FINALISED, S.QUEUED, S.ON_HOLD},
    S.MANUALLY_FINALISED: {S.PUBLISHED, S.NEEDS_REVIEW, S.QUEUED, S.ON_HOLD},
    S.DISQUALIFIED: set(),
    S.PUBLISHED: set(),
}


def can_move(current: str, new: S) -> bool:
    return new in ALLOWED[S(current)]


def move(submission: Submission, new: S) -> None:
    if not can_move(submission.status, new):
        raise AppError(
            409,
            "WRONG_STATUS",
            f"A project with the status {submission.status} cannot change to {new}.",
        )
    submission.status = new
