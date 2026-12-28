"""Receives a ZIP as the raw request body and streams it to disk under a random name."""

import hashlib
import os
import secrets
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import unquote
from uuid import UUID

from fastapi import Request
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.rate_limit import window
from app.packer.unzip import UnsafeZip, list_zip
from app.services import audit


def header_text(request: Request, name: str, limit: int) -> str:
    """Names travel in headers, percent-encoded, so they never appear in an address or a log."""
    try:
        value = unquote(request.headers.get(name, ""), errors="strict").strip()
    except UnicodeDecodeError:
        value = ""
    if not value or len(value) > limit or any(ord(c) < 32 or ord(c) == 127 for c in value):
        raise AppError(422, "INVALID_INPUT", f"Send a valid name in {name}.")
    return value


@dataclass
class Upload:
    name: str
    stored_name: str
    path: Path
    size: int = 0
    sha256: str = ""
    saved: bool = False

    async def save[T](self, work: Callable[[], T]) -> T:
        """Keep the file only when the database change was committed."""
        result = await run_in_threadpool(work)
        self.saved = True
        return result


@asynccontextmanager
async def receive_file(
    request: Request, db: Session, user_id: UUID, limit_mb: int, ending: str = "bin"
) -> AsyncIterator[Upload]:
    """Any upload: a random name, outside the web folder, readable only for the app."""
    settings = get_settings()
    window.check(f"upload:{user_id}", settings.rate_limit_upload_per_hour, 3600)
    name = header_text(request, "x-file-name", 255)
    # End the transaction, so a slow upload does not hold a database connection.
    await run_in_threadpool(db.commit)
    folder = settings.data_dir / "uploads"
    stored = f"{secrets.token_hex(20)}.{ending}"
    upload = Upload(name=name, stored_name=stored, path=folder / stored)
    digest = hashlib.sha256()
    try:
        await run_in_threadpool(folder.mkdir, 0o700, True, True)
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
        with os.fdopen(os.open(upload.path, flags, 0o600), "wb") as file:
            async for chunk in request.stream():
                upload.size += len(chunk)
                if upload.size > limit_mb * 1_048_576:
                    raise AppError(413, "TOO_LARGE", f"This file is larger than {limit_mb} MB.")
                digest.update(chunk)
                await run_in_threadpool(file.write, chunk)
        upload.sha256 = digest.hexdigest()
        yield upload
    except ClientDisconnect:
        raise AppError(400, "UPLOAD_STOPPED", "The upload was interrupted.") from None
    finally:
        if not upload.saved:
            upload.path.unlink(missing_ok=True)


@asynccontextmanager
async def receive_zip(
    request: Request, db: Session, actor: audit.Actor, user_id: UUID, hackathon_id: UUID
) -> AsyncIterator[Upload]:
    settings = get_settings()
    async with receive_file(request, db, user_id, settings.max_zip_mb, "zip") as upload:
        try:
            await run_in_threadpool(list_zip, upload.path, settings.zip_limits)
        except UnsafeZip as error:
            refused = {"file": upload.name, "sha256": upload.sha256, "bytes": upload.size}

            def note(reason: str) -> None:
                audit.record(
                    db,
                    actor,
                    "UPLOAD_REJECTED",
                    "hackathon",
                    hackathon_id,
                    hackathon_id=hackathon_id,
                    after=refused,
                    reason=reason,
                )
                db.commit()

            await run_in_threadpool(note, str(error))
            raise AppError(422, "ZIP_REJECTED", str(error)) from None
        yield upload
