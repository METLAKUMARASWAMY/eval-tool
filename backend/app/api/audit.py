from datetime import date, datetime, time, timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query
from sqlalchemy import func, or_, select

from app.api.deps import AdminUser, Db
from app.core.errors import AppError
from app.models import AuditLog, Hackathon, User
from app.schemas.access import AuditCheck, AuditOut, AuditProblem
from app.schemas.common import Page
from app.services.audit import verify_chain

router = APIRouter(prefix="/audit", tags=["audit"])


@router.get("")
def list_audit(
    _: AdminUser,
    db: Db,
    action: Annotated[str | None, Query(max_length=64, pattern=r"^[A-Z_]+$")] = None,
    hackathon_id: UUID | None = None,
    person: Annotated[str, Query(max_length=120)] = "",
    # Days in UTC, both included.
    since: date | None = None,
    until: date | None = None,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 50,
) -> Page[AuditOut]:
    where = []
    if action:
        where.append(AuditLog.action == action)
    if hackathon_id:
        where.append(AuditLog.hackathon_id == hackathon_id)
    if name := person.strip():
        where.append(
            or_(
                User.name.icontains(name, autoescape=True),
                User.email.icontains(name, autoescape=True),
            )
        )
    if since:
        where.append(AuditLog.at >= func.timezone("UTC", datetime.combine(since, time())))
    if until:
        end = datetime.combine(min(until, date(9999, 12, 30)) + timedelta(days=1), time())
        where.append(AuditLog.at < func.timezone("UTC", end))
    query = select(AuditLog, User.name, Hackathon.name).outerjoin(
        User, User.id == AuditLog.actor_id
    )
    rows = db.execute(
        query.outerjoin(Hackathon, Hackathon.id == AuditLog.hackathon_id)
        .where(*where)
        .order_by(AuditLog.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    items = []
    for row, actor_name, hackathon_name in rows:
        item = AuditOut.model_validate(row)
        item.actor_name, item.hackathon_name = actor_name, hackathon_name
        items.append(item)
    count = select(func.count()).select_from(AuditLog).outerjoin(User, User.id == AuditLog.actor_id)
    total = db.scalar(count.where(*where)) or 0
    return Page(items=items, total=total, page=page, page_size=page_size)


@router.get("/verify")
def verify_audit(
    _: AdminUser,
    db: Db,
    entry: Annotated[int | None, Query(ge=1)] = None,
    code: Annotated[str | None, Query(pattern=r"^[0-9a-f]{64}$")] = None,
) -> AuditCheck:
    """Checks every entry. An entry number and code that someone wrote down earlier can be
    compared too. Only that also finds a change by a person who controls the whole database."""
    if (entry is None) != (code is None):
        raise AppError(422, "INVALID_INPUT", "Enter both the number of entries and the code.")
    check = verify_chain(db, (entry, code) if entry and code else None)
    return AuditCheck(
        intact=not check.problems and check.note_matches is not False,
        entries=check.entries,
        problems=[AuditProblem.model_validate(p) for p in check.problems],
        last_hash=check.last_hash,
        note_matches=check.note_matches,
    )
