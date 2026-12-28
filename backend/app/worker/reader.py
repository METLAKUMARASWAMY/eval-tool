"""Reads files of problem statements, beside the queue, so nobody waits for the judges.

Each file is read in a separate process that is stopped when it needs too much time or memory.
"""

import hashlib
import logging
import os
import secrets
import tempfile
import threading
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import CoreSettings, get_core_settings
from app.models import FileKind, FileState, ProblemFile
from app.packer.unzip import UnsafeZip
from app.reader.common import ReadLimits
from app.reader.read import Part, Result, read_file
from app.services import problem
from app.worker.limited import TooHeavy, run_limited
from app.worker.retention import delete_old_code

log = logging.getLogger("app.worker")
ATTEMPTS = 2
KEEP_UNUSED = timedelta(hours=24)


def limits_of(settings: CoreSettings) -> ReadLimits:
    size = settings.problem_file_mb * 1_048_576
    return ReadLimits(
        file_bytes=size,
        pages=settings.problem_max_pages,
        unpacked_bytes=size * 5,
        entries=2_000,
        files=settings.problem_max_files,
    )


def _store(folder: Path, data: bytes) -> str:
    name = f"{secrets.token_hex(20)}.bin"
    with os.fdopen(os.open(folder / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
        f.write(data)
    return name


def _rows(found: Result | Part) -> dict[str, object] | None:
    return {"rows": found.rows, "row_count": found.row_count} if found.rows else None


def _save(db: Session, file: ProblemFile, result: Result, folder: Path) -> None:
    file.state, file.text, file.notes = FileState.READY, result.text, result.notes
    if file.kind != FileKind.ZIP:
        file.listing = _rows(result)
        return
    file.listing = {
        "skipped": [{"path": p, "reason": reason} for p, reason in result.skipped],
        "skipped_total": result.skipped_total,
        "code": result.code[:500],
        "code_total": len(result.code),
    }
    parts = [(p.name, p.kind, p.data, p.text, p.notes, p.problem, _rows(p)) for p in result.parts]
    if result.starter and result.code:
        parts.append(("starter-code.zip", FileKind.STARTER, result.starter, None, [], None, None))
    for number, (name, kind, data, text, notes, why, rows) in enumerate(parts):
        db.add(
            ProblemFile(
                uploaded_by=file.uploaded_by,
                parent_id=file.id,
                name=name,
                kind=kind,
                size_bytes=len(data),
                sha256=hashlib.sha256(data).hexdigest(),
                stored_name=_store(folder, data),
                state=FileState.FAILED if why else FileState.READY,
                problem=why,
                text=text,
                notes=notes,
                listing=rows,
                # Keeps the order of the files in the ZIP.
                created_at=file.created_at + timedelta(microseconds=number + 1),
            )
        )


def read_one(make: sessionmaker[Session]) -> bool:
    """Read the oldest waiting file. Return False when there is none."""
    settings = get_core_settings()
    with make() as db:
        file = db.scalar(
            select(ProblemFile)
            .where(ProblemFile.state == FileState.WAITING)
            .order_by(ProblemFile.created_at)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if file is None:
            return False
        file.state, file.attempts = FileState.READING, file.attempts + 1
        own, stored, kind, attempts = file.id, file.stored_name, file.kind, file.attempts
        db.commit()
    folder = settings.data_dir / "uploads"
    result, why = None, ""
    try:
        with tempfile.TemporaryDirectory() as scratch:
            result = run_limited(
                read_file, folder / stored, kind, limits_of(settings), Path(scratch) / "part",
                seconds=settings.problem_read_seconds,
                memory=settings.problem_read_memory_mb * 1_048_576,
            )  # fmt: skip
    except UnsafeZip as error:
        why = str(error)
    except TooHeavy as error:
        why = f"This file is too heavy to read. {error} Paste its text instead."
    except Exception:
        log.exception("reading the problem file %s failed", own)
        why = "This file could not be read. Try again, or paste its text."
        if attempts < ATTEMPTS:
            _put_back(make, own)
            return True
    with make() as db:
        current = db.scalar(select(ProblemFile).where(ProblemFile.id == own).with_for_update())
        if current:  # The Admin may have removed it meanwhile.
            if result:
                _save(db, current, result, folder)
            else:
                current.state, current.problem = FileState.FAILED, why
        db.commit()
    return True


def _put_back(make: sessionmaker[Session], own: UUID) -> None:
    with make() as db:
        db.execute(update(ProblemFile).where(ProblemFile.id == own).values(state=FileState.WAITING))
        db.commit()


def recover(make: sessionmaker[Session]) -> None:
    """At start, a file that is being read can only be left over from a worker that stopped."""
    with make() as db:
        db.execute(
            update(ProblemFile)
            .where(ProblemFile.state == FileState.READING, ProblemFile.attempts < ATTEMPTS)
            .values(state=FileState.WAITING)
        )
        db.execute(
            update(ProblemFile)
            .where(ProblemFile.state == FileState.READING)
            .values(state=FileState.FAILED, problem="This file could not be read.")
        )
        db.commit()


def clean_up(make: sessionmaker[Session], older_than: timedelta = KEEP_UNUSED) -> int:
    """Delete uploads that never became part of a problem statement."""
    folder = get_core_settings().data_dir / "uploads"
    with make() as db:
        files = problem.unused(db, datetime.now(UTC) - older_than)
        names = [name for file in files for name in problem.remove(db, file)]
        db.commit()
    for name in names:
        (folder / name).unlink(missing_ok=True)
    return len(files)


def run(make: sessionmaker[Session], stop: threading.Event) -> None:
    """The loop of the reading thread."""
    next_clean = datetime.now(UTC)
    while not stop.is_set():
        try:
            if datetime.now(UTC) >= next_clean:
                clean_up(make)
                delete_old_code(make)
                next_clean = datetime.now(UTC) + timedelta(hours=1)
            busy = read_one(make)
        except SQLAlchemyError:
            log.error("the reader lost the database, trying again")
            busy = False
            stop.wait(5)
        if not busy:
            stop.wait(0.5)
