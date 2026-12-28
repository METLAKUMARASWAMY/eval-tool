"""The problem statement: its files, its text and its versions."""

import re
import unicodedata
from collections import defaultdict
from pathlib import Path
from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from app.api.deps import (
    AdminHackathon,
    AdminUser,
    CurrentUser,
    Db,
    Identity,
    MemberHackathon,
    ReviewerHackathon,
    lock_hackathon,
)
from app.api.uploads import header_text, receive_file
from app.core.config import get_settings
from app.core.errors import AppError, not_found
from app.models import (
    FileKind,
    FileState,
    Hackathon,
    HackathonStatus,
    ProblemFile,
    ProblemVersion,
    Role,
    User,
)
from app.packer.unzip import UnsafeZip
from app.reader.read import check_start, kind_of
from app.schemas.problem import (
    FilePreview,
    OriginalFile,
    PartOut,
    ProblemCheckIn,
    ProblemCheckOut,
    ProblemFileOut,
    ProblemIn,
    ProblemOut,
    ProblemPublic,
    StarterOut,
    VersionOut,
)
from app.schemas.results import PlanOut
from app.services import audit, calibration, evaluation, problem, starter

router = APIRouter(tags=["problem"])
MAX_WAITING = 40


def file_name(name: str) -> str:
    """The name without folders and without characters that a computer could misunderstand."""
    return re.sub(r'[\x00-\x1f\x7f/\\:*?"<>|]+', "-", name.rsplit("/", 1)[-1])[:100] or "file"


def attachment(path: Path, name: str) -> Response:
    """Always saved, never opened by the browser as a page."""
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        raise not_found("file") from None
    clean = file_name(name)
    ascii_name = unicodedata.normalize("NFKD", clean).encode("ascii", "ignore").decode()
    safe = re.sub(r"[^A-Za-z0-9.]+", "-", ascii_name).strip("-.") or "file"
    return Response(
        data,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="{safe}"; '
            f"filename*=UTF-8''{quote(clean, safe='')}"
        },
    )


def _files(db: Session, rows: list[ProblemFile]) -> list[ProblemFileOut]:
    parts: dict[UUID | None, list[ProblemFile]] = defaultdict(list)
    for part in db.scalars(
        select(ProblemFile)
        .options(undefer(ProblemFile.text))
        .where(
            ProblemFile.parent_id.in_([r.id for r in rows]), ProblemFile.kind != FileKind.STARTER
        )
        .order_by(ProblemFile.created_at)
    ):
        parts[part.parent_id].append(part)
    return [
        ProblemFileOut(
            **PartOut.model_validate(row).model_dump(),
            parts=[PartOut.model_validate(p) for p in parts[row.id]],
            **((row.listing or {}) if row.kind == FileKind.ZIP else {}),
        )
        for row in rows
    ]


def _own(db: Session, identity: Identity, ids: list[UUID]) -> list[ProblemFile]:
    """An upload that is not saved yet belongs only to the Admin who made it."""
    rows = db.scalars(
        select(ProblemFile)
        .options(undefer(ProblemFile.text))
        .where(
            ProblemFile.id.in_(ids),
            ProblemFile.uploaded_by == identity.user.id,
            ProblemFile.parent_id.is_(None),
        )
    )
    found = {row.id: row for row in rows}
    return [found[i] for i in dict.fromkeys(ids) if i in found]


@router.post("/problem-files", status_code=201)
async def upload_problem_file(request: Request, admin: AdminUser, db: Db) -> ProblemFileOut:
    """One file per request, so a bad one never affects the others."""
    settings = get_settings()
    name = header_text(request, "x-file-name", 255)
    kind = kind_of(name)
    if kind is None:
        raise AppError(422, "WRONG_TYPE", "Use a PDF, DOCX, TXT, MD, CSV or ZIP file.")

    def check(path: Path) -> None:
        with path.open("rb") as file:
            start = file.read(4_096)
        try:
            if not start:
                raise UnsafeZip("This file is empty.")
            check_start(kind, start)
        except UnsafeZip as error:
            raise AppError(422, "WRONG_TYPE", str(error)) from None

    async with receive_file(request, db, admin.user.id, settings.problem_file_mb) as upload:

        def save() -> ProblemFileOut:
            check(upload.path)
            if problem.count_waiting(db, admin.user.id) >= MAX_WAITING:
                raise AppError(429, "TOO_MANY_FILES", "Wait until the other files are read.")
            row = ProblemFile(
                uploaded_by=admin.user.id,
                name=name,
                kind=kind,
                size_bytes=upload.size,
                sha256=upload.sha256,
                stored_name=upload.stored_name,
                state=FileState.WAITING,
                notes=[],
            )
            db.add(row)
            db.commit()
            return _files(db, [row])[0]

        return await upload.save(save)


@router.get("/problem-files")
def list_problem_files(
    admin: AdminUser, db: Db, id: Annotated[list[UUID], Query(min_length=1, max_length=50)]
) -> list[ProblemFileOut]:
    return _files(db, _own(db, admin, id))


@router.delete("/problem-files/{file_id}", status_code=204)
def remove_problem_file(file_id: UUID, admin: AdminUser, db: Db) -> None:
    """Only an upload that is not part of a saved problem statement."""
    rows = [f for f in problem.unused_now(db, admin.user.id) if f.id == file_id]
    if not rows:
        raise not_found("file")
    names = problem.remove(db, rows[0])
    db.commit()
    for name in names:
        (get_settings().data_dir / "uploads" / name).unlink(missing_ok=True)


@router.post("/problem-check")
def check_problem(body: ProblemCheckIn, _: AdminUser, db: Db) -> ProblemCheckOut:
    """The length of a text, and what saving it would mean. Saves nothing."""
    settings = get_settings()
    used, plan = problem.tokens(settings, body.text), None
    if body.hackathon_id:
        hackathon = db.get(Hackathon, body.hackathon_id)
        if hackathon is None:
            raise not_found("hackathon")
        changed = body.text.strip() != problem.current(db, hackathon.id).text
        if changed and problem.in_use(db, hackathon):
            plan = PlanOut.model_validate(
                evaluation.estimate(db, hackathon, settings, again=True, problem_tokens=used)
            )
    return ProblemCheckOut(tokens=used, limit=settings.problem_token_limit, plan=plan)


def _out(db: Session, hackathon: Hackathon, role: str) -> ProblemPublic:
    now = problem.current(db, hackathon.id)

    def files(version_id: UUID) -> list[OriginalFile]:
        rows = problem.visible_files(db, hackathon.id, version_id)
        return [OriginalFile.model_validate(f) for f in rows]

    public = ProblemPublic(
        version=now.version, text=now.text, saved_at=now.saved_at, files=files(now.id)
    )
    if role == Role.VIEWER:
        return public
    rows = db.execute(
        select(ProblemVersion, User.name)
        .join(User, User.id == ProblemVersion.saved_by)
        .where(ProblemVersion.hackathon_id == hackathon.id)
        .order_by(ProblemVersion.version.desc())
    )
    return ProblemOut(
        **public.model_dump(),
        tokens=now.tokens,
        limit=get_settings().problem_token_limit,
        versions=[
            VersionOut(
                version=v.version,
                saved_by=name,
                saved_at=v.saved_at,
                reason=v.reason,
                used=v.used_at is not None,
                is_current=v.is_current,
                text=v.text,
                files=files(v.id),
            )
            for v, name in rows
        ],
    )


@router.get("/hackathons/{hackathon_id}/problem")
def get_problem(
    hackathon: MemberHackathon, identity: CurrentUser, db: Db
) -> ProblemOut | ProblemPublic:
    return _out(db, hackathon, identity.user.role)


@router.put("/hackathons/{hackathon_id}/problem")
def save_problem(
    body: ProblemIn, hackathon: AdminHackathon, admin: AdminUser, db: Db
) -> ProblemOut | ProblemPublic:
    lock_hackathon(db, hackathon)
    if hackathon.status == HackathonStatus.PUBLISHED:
        raise AppError(409, "PUBLISHED", "The results are published, so nothing can change.")
    calibration.not_running(db, hackathon)
    old_files = [f.name for f in problem.visible_files(
        db, hackathon.id, problem.current(db, hackathon.id).id)]  # fmt: skip
    saved = problem.change(
        db, get_settings(), hackathon, admin.user.id, body.text, body.files,
        body.projects, body.reason,
    )  # fmt: skip
    db.flush()
    new_files = [f.name for f in problem.visible_files(db, hackathon.id, saved.after.id)]
    if saved.after.text != saved.before_text or old_files != new_files:
        audit.record(
            db,
            admin.actor,
            "PROBLEM_CHANGED",
            "hackathon",
            hackathon.id,
            hackathon_id=hackathon.id,
            before={"version": saved.before.version, "text": saved.before_text, "files": old_files},
            after={
                "version": saved.after.version,
                "text": saved.after.text,
                "files": new_files,
                "projects_evaluated_again": saved.again,
            },
            reason=body.reason,
        )
    if body.starter_from:
        starter.from_problem_zip(
            db, admin.actor, admin.user.id, hackathon, body.starter_from, body.compare_again
        )
    db.commit()
    return _out(db, hackathon, admin.user.role)


def _visible(
    file_id: UUID, hackathon: MemberHackathon, identity: CurrentUser, db: Db
) -> ProblemFile:
    """Viewers get the files of the current version. Staff can also open those of old ones."""
    viewer = identity.user.role == Role.VIEWER
    version = problem.current(db, hackathon.id).id if viewer else None
    for file in problem.visible_files(db, hackathon.id, version):
        if file.id == file_id:
            return file
    raise not_found("file")


VisibleFile = Annotated[ProblemFile, Depends(_visible)]


@router.get("/hackathons/{hackathon_id}/problem/files/{file_id}")
def preview_problem_file(file: VisibleFile) -> FilePreview:
    """Only the text that was read from it. The browser never renders the file itself."""
    return FilePreview(name=file.name, notes=file.notes, text=file.text or "")


@router.get("/hackathons/{hackathon_id}/problem/files/{file_id}/download", response_class=Response)
def download_problem_file(file: VisibleFile) -> Response:
    return attachment(get_settings().data_dir / "uploads" / file.stored_name, file.name)


@router.get("/hackathons/{hackathon_id}/starter")
def get_starter(hackathon: ReviewerHackathon, db: Db) -> StarterOut:
    """Not for Viewers."""
    state, why = starter.state_of(db, hackathon)
    return StarterOut(
        file_name=hackathon.starter_file_name,
        state=state,
        problem=why,
        text=hackathon.starter_text,
    )


@router.get("/hackathons/{hackathon_id}/starter/download", response_class=Response)
def download_starter(hackathon: ReviewerHackathon) -> Response:
    if not hackathon.starter_stored_name or not hackathon.starter_file_name:
        raise not_found("starter code")
    path = get_settings().data_dir / "uploads" / hackathon.starter_stored_name
    return attachment(path, hackathon.starter_file_name)
