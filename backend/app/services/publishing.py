"""Publishing fixes all results of one hackathon. Nothing can change afterwards."""

from collections import Counter
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.models import (
    Hackathon,
    HackathonStatus,
    JobKind,
    ModelRun,
    Submission,
    SubmissionStatus,
)
from app.services import jobs
from app.services.scores import final_scores
from app.services.status import move

KEEP_FILES_DAYS = 90  # After publishing. See app/worker/retention.py.
FINISHED = (SubmissionStatus.AUTO_FINALISED, SubmissionStatus.MANUALLY_FINALISED)


def _kept(db: Session, hackathon: Hackathon) -> list[Submission]:
    query = select(Submission).where(
        Submission.hackathon_id == hackathon.id, Submission.is_kept.is_(True)
    )
    return list(db.scalars(query.order_by(Submission.id)))


def _count(number: int, one: str, more: str) -> str:
    return f"1 {one}" if number == 1 else f"{number} {more}"


def used_test_mode(db: Session, hackathon: Hackathon) -> bool:
    setup = hackathon.evaluation_setup
    if setup and setup["mode"] != "live":
        return True
    query = (
        select(ModelRun.id)
        .join(Submission, Submission.id == ModelRun.submission_id)
        .where(
            Submission.hackathon_id == hackathon.id,
            ModelRun.superseded_at.is_(None),
            ModelRun.mode != "live",
        )
    )
    return db.scalar(query.limit(1)) is not None


def finished(db: Session, hackathon: Hackathon) -> list[Submission]:
    return [s for s in _kept(db, hackathon) if s.status in FINISHED]


def blockers(db: Session, hackathon: Hackathon) -> list[str]:
    """Why the results cannot be published yet, in plain words. Empty when they can."""
    if hackathon.status == HackathonStatus.PUBLISHED:
        return ["The results are already published."]
    found = []
    if hackathon.is_calibration:
        found.append("A calibration set can never be published.")
    if hackathon.status != HackathonStatus.CLOSED:
        found.append("Submissions are not closed.")
    undecided = db.scalar(
        select(func.count(func.distinct(Submission.team_key))).where(
            Submission.hackathon_id == hackathon.id, Submission.is_kept.is_(None)
        )
    )
    if undecided:
        teams = _count(undecided, "team has", "teams have")
        found.append(f"{teams} several uploads. Choose which to keep.")
    kept = _kept(db, hackathon)
    states = Counter(s.status for s in kept)
    held = states.pop(SubmissionStatus.ON_HOLD, 0)
    review = states.pop(SubmissionStatus.NEEDS_REVIEW, 0)
    ended = sum(states.pop(s, 0) for s in FINISHED)
    states.pop(SubmissionStatus.DISQUALIFIED, 0)
    # Every other status, also one that is added later, means that the project is not finished.
    if unfinished := states.total():
        found.append(_count(unfinished, "project is", "projects are") + " not finished.")
    if held:
        found.append(_count(held, "project is", "projects are") + " on hold.")
    if review:
        found.append(_count(review, "project needs", "projects need") + " a review by a person.")
    if any(jobs.unfinished(db, hackathon.id, kind) for kind in (JobKind.STARTER, JobKind.CHECK)):
        found.append("The check for copies is not finished.")
    scored = [s.id for s in kept if s.status in FINISHED]
    if missing := len(scored) - len(final_scores(db, scored)):
        found.append(_count(missing, "project has", "projects have") + " no valid score.")
    if not ended:
        found.append("No project has a final score.")
    if used_test_mode(db, hackathon):
        found.append(
            "The marks come from test mode, not from real judges. They can never be published."
        )
    return found


def publish(db: Session, hackathon: Hackathon, projects: int) -> int:
    if reasons := blockers(db, hackathon):
        raise AppError(409, "NOT_READY", " ".join(reasons))
    ready = finished(db, hackathon)
    if len(ready) != projects:
        raise AppError(
            409, "PLAN_CHANGED", "The number of projects changed. Look at the numbers again."
        )
    for submission in ready:
        move(submission, SubmissionStatus.PUBLISHED)
    hackathon.status = HackathonStatus.PUBLISHED
    hackathon.published_at = datetime.now(UTC)
    db.flush()
    return len(ready)
