"""Saves the problem statement. The caller holds the lock on the hackathon."""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session, aliased

from app.core.config import CoreSettings
from app.core.errors import AppError
from app.models import (
    DOCUMENTS,
    FileKind,
    FileState,
    Hackathon,
    JobKind,
    ManualReview,
    ModelRun,
    ProblemFile,
    ProblemVersion,
    ProblemVersionFile,
    Submission,
)
from app.packer.pack import token_counter
from app.services import evaluation, jobs


def tokens(settings: CoreSettings, text: str) -> int:
    """For the judge that needs more tokens."""
    return max(token_counter(settings.tokenizer_dir)(text))


def current(db: Session, hackathon_id: UUID) -> ProblemVersion:
    return db.scalars(
        select(ProblemVersion).where(
            ProblemVersion.hackathon_id == hackathon_id, ProblemVersion.is_current
        )
    ).one()


def in_use(db: Session, hackathon: Hackathon) -> bool:
    """Has the evaluation started, or is there any result that counts?"""
    return hackathon.evaluation_started_at is not None or any(
        db.scalar(
            select(kind.id)
            .join(Submission, Submission.id == kind.submission_id)
            .where(Submission.hackathon_id == hackathon.id, kind.superseded_at.is_(None))
            .limit(1)
        )
        for kind in (ModelRun, ManualReview)
    )


def usable_files(db: Session, user_id: UUID, hackathon_id: UUID | None, ids: list[UUID]) -> None:
    """Only own new files, or files that this hackathon already has. Never those of another one."""
    if len(set(ids)) != len(ids):
        raise AppError(400, "WRONG_FILES", "A file is in the list twice.")
    linked = select(ProblemVersionFile.file_id)
    here = linked.join(ProblemVersion, ProblemVersion.id == ProblemVersionFile.version_id).where(
        ProblemVersion.hackathon_id == hackathon_id
    )
    found = set(
        db.scalars(
            select(ProblemFile.id)
            .where(
                ProblemFile.id.in_(ids),
                ProblemFile.kind.in_(DOCUMENTS),
                ProblemFile.state == FileState.READY,
                or_(
                    (ProblemFile.uploaded_by == user_id) & ProblemFile.id.not_in(linked),
                    ProblemFile.id.in_(here),
                ),
            )
            .with_for_update()
        )
    )
    if found != set(ids):
        raise AppError(
            400, "WRONG_FILES", "One of these files is not ready or was removed. Add it again."
        )


def _link(db: Session, version: ProblemVersion, ids: list[UUID]) -> None:
    db.execute(delete(ProblemVersionFile).where(ProblemVersionFile.version_id == version.id))
    db.add_all(
        ProblemVersionFile(version_id=version.id, file_id=file_id, position=position)
        for position, file_id in enumerate(ids)
    )


def file_ids(db: Session, version_id: UUID) -> list[UUID]:
    return list(
        db.scalars(
            select(ProblemVersionFile.file_id)
            .where(ProblemVersionFile.version_id == version_id)
            .order_by(ProblemVersionFile.position)
        )
    )


def check_text(settings: CoreSettings, text: str) -> int:
    used = tokens(settings, text)
    if used > settings.problem_token_limit:
        raise AppError(
            422,
            "PROBLEM_TOO_LONG",
            f"The problem statement has {used:,} tokens. At most {settings.problem_token_limit:,} "
            "are allowed. Shorten it. Nothing was cut or saved.",
        )
    return used


def first(
    db: Session, settings: CoreSettings, hackathon: Hackathon, user_id: UUID, text: str,
    files: list[UUID],
) -> ProblemVersion:  # fmt: skip
    used = check_text(settings, text)
    usable_files(db, user_id, None, files)
    version = ProblemVersion(
        hackathon_id=hackathon.id, version=1, text=text, tokens=used, saved_by=user_id
    )
    db.add(version)
    db.flush()
    _link(db, version, files)
    return version


@dataclass(frozen=True)
class Saved:
    before: ProblemVersion
    before_text: str
    after: ProblemVersion
    again: int | None  # How many projects are evaluated again. None: not needed.


def change(
    db: Session, settings: CoreSettings, hackathon: Hackathon, user_id: UUID, text: str,
    files: list[UUID], projects: int | None, reason: str | None,
) -> Saved:  # fmt: skip
    old = current(db, hackathon.id)
    usable_files(db, user_id, hackathon.id, files)
    before = old.text
    if text == before:
        # The judges see no difference, so only the list of files changes.
        _link(db, old, files)
        return Saved(old, before, old, None)
    used, again = check_text(settings, text), None
    if in_use(db, hackathon):
        plan = evaluation.estimate(db, hackathon, settings, again=True, problem_tokens=used)
        if projects is None or reason is None:
            raise AppError(
                409,
                "CONFIRM_REEVALUATION",
                f"Projects to evaluate again: {plan.projects}. Confirm this and give a reason.",
            )
        if projects != plan.projects:
            raise AppError(
                409, "PLAN_CHANGED", "The number of projects changed. Look at the numbers again."
            )
        again = plan.projects
    if old.used_at is None and again is None:
        old.text, old.tokens, old.saved_by = text, used, user_id
        old.saved_at = datetime.now(UTC)
        db.flush()
        _link(db, old, files)
        return Saved(old, before, old, None)
    old.is_current = False
    db.flush()  # Only one version may be the current one at any moment.
    new = ProblemVersion(
        hackathon_id=hackathon.id,
        version=old.version + 1,
        text=text,
        tokens=used,
        reason=reason,
        saved_by=user_id,
    )
    db.add(new)
    db.flush()
    _link(db, new, files)
    if again is not None:
        evaluation.restart(db, hackathon, settings)
        if hackathon.evaluation_started_at:
            new.used_at = datetime.now(UTC)
            db.flush()
            evaluation.queue(db, hackathon)
    return Saved(old, before, new, again)


def starter_of(db: Session, user_id: UUID, zip_id: UUID) -> tuple[ProblemFile, ProblemFile]:
    """The uploaded ZIP and the ZIP with only its code files."""
    source = db.get(ProblemFile, zip_id)
    code = db.scalar(
        select(ProblemFile).where(
            ProblemFile.parent_id == zip_id, ProblemFile.kind == FileKind.STARTER
        )
    )
    if source is None or code is None or source.uploaded_by != user_id:
        raise AppError(400, "WRONG_FILES", "This ZIP has no code files. Add it again.")
    return source, code


def set_starter(
    db: Session, hackathon: Hackathon, name: str | None, stored_name: str | None
) -> None:
    """The worker reads the new code. If the projects were compared before, it does that again."""
    hackathon.starter_file_name, hackathon.starter_stored_name = name, stored_name
    hackathon.starter_fingerprints = hackathon.starter_text = None
    jobs.add(db, JobKind.STARTER, hackathon.id)


def visible_files(
    db: Session, hackathon_id: UUID, version_id: UUID | None = None
) -> list[ProblemFile]:
    """Files of one version, or of all versions of a hackathon."""
    query = (
        select(ProblemFile)
        .join(ProblemVersionFile, ProblemVersionFile.file_id == ProblemFile.id)
        .join(ProblemVersion, ProblemVersion.id == ProblemVersionFile.version_id)
        .where(ProblemVersion.hackathon_id == hackathon_id)
    )
    if version_id:
        query = query.where(ProblemVersion.id == version_id).order_by(ProblemVersionFile.position)
    return list(dict.fromkeys(db.scalars(query)))


def unused(db: Session, before: datetime) -> list[ProblemFile]:
    """Uploads that were never saved: not linked, and no part of them is linked or used."""
    child = aliased(ProblemFile)
    linked = select(ProblemVersionFile.file_id)
    starters = select(Hackathon.starter_stored_name).where(
        Hackathon.starter_stored_name.is_not(None)
    )
    keep = select(child.parent_id).where(
        child.parent_id.is_not(None),
        or_(child.id.in_(linked), child.stored_name.in_(starters)),
    )
    return list(
        db.scalars(
            select(ProblemFile)
            .where(
                ProblemFile.parent_id.is_(None),
                ProblemFile.created_at < before,
                ProblemFile.id.not_in(linked),
                ProblemFile.id.not_in(keep),
            )
            .with_for_update(skip_locked=True)
        )
    )


def unused_now(db: Session, user_id: UUID) -> list[ProblemFile]:
    return [f for f in unused(db, datetime.now(UTC)) if f.uploaded_by == user_id]


def remove(db: Session, file: ProblemFile) -> list[str]:
    """Delete an upload with everything read from it. Returns the names of the stored files."""
    names = list(
        db.scalars(select(ProblemFile.stored_name).where(ProblemFile.parent_id == file.id))
    )
    names.append(file.stored_name)
    db.delete(file)
    db.flush()
    return names


def count_waiting(db: Session, user_id: UUID) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(ProblemFile)
            .where(
                ProblemFile.uploaded_by == user_id,
                ProblemFile.state.in_([FileState.WAITING, FileState.READING]),
            )
        )
        or 0
    )
