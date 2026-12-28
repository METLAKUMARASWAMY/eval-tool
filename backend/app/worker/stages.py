"""What each kind of job does. Each stage saves its result and its job state in one transaction."""

import logging
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker, undefer

from app.core.config import CoreSettings, get_core_settings
from app.models import (
    Hackathon,
    HackathonStatus,
    Job,
    JobKind,
    PackedFile,
    PlagiarismCheck,
    PlagiarismMatch,
    SimilarPair,
    Submission,
    SubmissionStatus,
)
from app.packer.pack import Packed, pack, token_counter
from app.packer.unzip import UnsafeZip, ZipLimits
from app.services import audit, evaluation, jobs, plagiarism
from app.services.gate import open_matches
from app.services.status import can_move, move
from app.worker.judging import evaluate_stage, locked, verify_stage
from app.worker.limited import TooHeavy, run_limited

log = logging.getLogger("app.worker")
UNSUPPORTED = "UNSUPPORTED_SUBMISSION"
SYSTEM = audit.Actor()


def pack_file(path: Path, limits: ZipLimits, tokenizers: Path, budget: int) -> Packed:
    return pack(path, limits, token_counter(tokenizers), budget)


def _pack(settings: CoreSettings, stored_name: str) -> Packed:
    result: Packed = run_limited(
        pack_file,
        settings.data_dir / "uploads" / stored_name,
        settings.zip_limits,
        settings.tokenizer_dir,
        settings.packed_token_limit,
        seconds=settings.job_timeout_seconds,
    )
    return result


def pack_stage(make: sessionmaker[Session], job_id: int) -> None:
    settings = get_core_settings()
    with make() as db:
        job = db.get_one(Job, job_id)
        submission = db.get_one(Submission, job.submission_id)
        stored_name, attempts = submission.stored_name, job.attempts
    result, problem = None, ""
    if submission.status == SubmissionStatus.UPLOADED:
        try:
            result = _pack(settings, stored_name)
        except UnsafeZip as error:
            problem = str(error)
        except TooHeavy as error:
            if attempts < settings.job_attempts:
                raise
            problem = f"This project is too heavy to process. {error}"
    with make() as db:
        job, hackathon = locked(db, job_id)
        submission = db.get_one(Submission, job.submission_id, with_for_update=True)
        if submission.status != SubmissionStatus.UPLOADED:
            jobs.finish(db, job, "Already done")
        elif result is None:
            submission.flags, submission.problem = [UNSUPPORTED], problem
            move(submission, SubmissionStatus.NEEDS_REVIEW)
            jobs.finish(db, job, problem)
        else:
            db.add(
                PackedFile(
                    submission_id=submission.id,
                    text=result.text,
                    text_sha256=result.text_sha256,
                    content_sha256=result.content_sha256,
                    tokens_a=result.tokens_a,
                    tokens_b=result.tokens_b,
                    details={
                        "files": result.files,
                        "removed": result.removed,
                        "removed_total": result.removed_total,
                        "secrets": result.secrets,
                        "injection": result.injection,
                        "summary": result.summary,
                    },
                    fingerprints=sorted({p[0] for f in result.prints.values() for p in f}),
                    sources=plagiarism.store_sources(result.sources, result.prints),
                )
            )
            submission.flags = result.flags
            move(submission, SubmissionStatus.PACKED)
            jobs.finish(db, job, f"{max(result.tokens_a, result.tokens_b)} tokens")
        db.flush()
        jobs.queue_check_if_ready(db, hackathon.id)
        db.commit()


def starter_stage(make: sessionmaker[Session], job_id: int) -> None:
    with make() as db:
        job = db.get_one(Job, job_id)
        stored_name = db.get_one(Hackathon, job.hackathon_id).starter_stored_name
    prints: list[int] | None = None
    shown = problem = None
    if stored_name:
        try:
            result = _pack(get_core_settings(), stored_name)
            prints = sorted({p[0] for f in result.prints.values() for p in f})
            shown = result.text
        except UnsafeZip as error:
            problem = str(error)
    with make() as db:
        job, hackathon = locked(db, job_id)
        if hackathon.starter_stored_name != stored_name:
            jobs.finish(db, job, "Replaced by a newer file")
        elif problem:
            job.attempts = 100  # Trying again cannot help. The Admin has to replace the file.
            jobs.fail(db, job, f"Starter code: {problem}", 1)
        else:
            hackathon.starter_fingerprints, hackathon.starter_text = prints, shown
            jobs.finish(db, job)
        db.flush()
        jobs.queue_check_if_ready(db, hackathon.id)
        db.commit()


def _kept(db: Session, hackathon_id: object) -> list[Submission]:
    """Every kept project that has a packed file, whatever happened to it later."""
    return list(
        db.scalars(
            select(Submission)
            .join(PackedFile, PackedFile.submission_id == Submission.id)
            .where(Submission.hackathon_id == hackathon_id, Submission.is_kept.is_(True))
            .order_by(Submission.id)
        )
    )


def check_stage(make: sessionmaker[Session], job_id: int) -> None:
    with make() as db:
        job = db.get_one(Job, job_id)
        hackathon = db.get_one(
            Hackathon, job.hackathon_id, options=[undefer(Hackathon.starter_fingerprints)]
        )
        settings_used = (hackathon.similarity_threshold, hackathon.starter_stored_name)
        threshold = hackathon.similarity_threshold
        compared = [s.id for s in _kept(db, hackathon.id)]
        projects = [
            plagiarism.Project(row[0], row[1], row[2], frozenset(row[3]))
            for row in db.execute(
                select(
                    Submission.id,
                    Submission.zip_sha256,
                    PackedFile.content_sha256,
                    PackedFile.fingerprints,
                )
                .join(PackedFile, PackedFile.submission_id == Submission.id)
                .where(Submission.id.in_(compared))
            )
        ]
        known = {
            (a, b)
            for a, b in db.execute(
                select(PlagiarismMatch.submission_a, PlagiarismMatch.submission_b).where(
                    PlagiarismMatch.hackathon_id == hackathon.id,
                    PlagiarismMatch.superseded_at.is_(None),
                )
            )
        }
        starter = frozenset(hackathon.starter_fingerprints or [])
        ignored = plagiarism.ignored_prints(projects, sorted(starter))
        everything = plagiarism.compare(projects, ignored, threshold, starter)
        compared_pairs = [match for match in everything if (match.a, match.b) not in known]
        # Only new starter code can clear a match. Its decisions and the other matches stay.
        gone = known - {(m.a, m.b) for m in everything if m.reason != plagiarism.SIMILAR}
        if not jobs.starter_changed(db, hackathon):
            gone = set()
        found = [m for m in compared_pairs if m.reason != plagiarism.SIMILAR]
        similar = [m for m in compared_pairs if m.reason == plagiarism.SIMILAR]
        shown = []
        for match in [*found, *similar]:
            blobs = {
                row.submission_id: row.sources
                for row in db.execute(
                    select(PackedFile.submission_id, PackedFile.sources).where(
                        PackedFile.submission_id.in_([match.a, match.b])
                    )
                )
            }
            shown.append(plagiarism.regions(blobs[match.a], blobs[match.b], ignored))

    with make() as db:
        job, hackathon = locked(db, job_id)
        submissions = {s.id: s for s in _kept(db, hackathon.id)}
        changed = (
            hackathon.status != HackathonStatus.CLOSED
            or sorted(submissions) != compared
            or (hackathon.similarity_threshold, hackathon.starter_stored_name) != settings_used
        )
        if changed:
            # A file, choice or setting changed meanwhile. Use nothing from this run.
            jobs.finish(db, job, "Projects or settings changed. A new check follows.")
        else:
            run = PlagiarismCheck(
                hackathon_id=hackathon.id,
                threshold=threshold,
                projects=len(projects),
                pairs=len(projects) * (len(projects) - 1) // 2,
                new_matches=len(found),
                starter_stored_name=hackathon.starter_stored_name,
            )
            db.add(run)
            db.flush()
            for match, areas in zip(similar, shown[len(found) :], strict=True):
                # Only for the Admin to look at. Nothing below reads it.
                db.add(
                    SimilarPair(
                        check_id=run.id,
                        submission_a=match.a,
                        submission_b=match.b,
                        similarity=match.similarity,
                        regions=areas,
                    )
                )
            for match, areas in zip(found, shown[: len(found)], strict=True):
                db.add(
                    PlagiarismMatch(
                        hackathon_id=hackathon.id,
                        check_id=run.id,
                        submission_a=match.a,
                        submission_b=match.b,
                        reason=match.reason,
                        similarity=match.similarity,
                        regions=areas,
                    )
                )
            db.flush()
            if gone:
                for old in db.scalars(
                    select(PlagiarismMatch).where(
                        PlagiarismMatch.hackathon_id == hackathon.id,
                        PlagiarismMatch.superseded_at.is_(None),
                    )
                ):
                    if (old.submission_a, old.submission_b) in gone:
                        old.superseded_at = datetime.now(UTC)
                db.flush()
            for submission in submissions.values():
                if open_matches(db, submission.id):
                    if can_move(submission.status, SubmissionStatus.ON_HOLD):
                        before = submission.status
                        move(submission, SubmissionStatus.ON_HOLD)
                        evaluation.withdraw(db, [submission.id])
                        audit.record(
                            db,
                            SYSTEM,
                            "PROJECT_ON_HOLD",
                            "submission",
                            submission.id,
                            hackathon_id=hackathon.id,
                            before={"status": before},
                            after={"status": submission.status, "check_id": str(run.id)},
                        )
                elif submission.status == SubmissionStatus.PACKED:
                    move(submission, SubmissionStatus.QUEUED)
                elif submission.status == SubmissionStatus.ON_HOLD and gone:
                    move(submission, SubmissionStatus.QUEUED)
                    audit.record(
                        db,
                        SYSTEM,
                        "PROJECT_RELEASED",
                        "submission",
                        submission.id,
                        hackathon_id=hackathon.id,
                        before={"status": SubmissionStatus.ON_HOLD},
                        after={"status": submission.status, "check_id": str(run.id)},
                        reason="The matching code is starter code now.",
                    )
                submission.checked_at = datetime.now(UTC)
            jobs.finish(db, job, f"{run.pairs} pairs compared, {len(found)} new matches")
        db.flush()
        if not jobs.queue_check_if_ready(db, hackathon.id):
            evaluation.queue(db, hackathon)
        db.commit()


STAGES = {
    JobKind.PACK: pack_stage,
    JobKind.STARTER: starter_stage,
    JobKind.CHECK: check_stage,
    JobKind.EVALUATE: evaluate_stage,
    JobKind.VERIFY: verify_stage,
}


def run_one(make: sessionmaker[Session]) -> bool:
    """Do the next job. Return False when there is nothing to do."""
    with make() as db:
        jobs.heartbeat(db)
        job = jobs.claim(db)
        db.commit()
    if job is None:
        return False
    try:
        STAGES[JobKind(job.kind)](make, job.id)
    except Exception as error:
        log.exception("job %s (%s) failed", job.id, job.kind)
        message = str(error) if isinstance(error, TooHeavy) else "Something went wrong on our side."
        with make() as db:
            current, _ = locked(db, job.id)
            jobs.fail(db, current, message, get_core_settings().job_attempts)
            db.commit()
    return True
