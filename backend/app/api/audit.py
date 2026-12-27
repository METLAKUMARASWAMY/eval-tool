from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import func, select

from app.api.deps import AdminUser, Db
from app.models import AuditLog, User
from app.schemas.access import AuditCheck, AuditOut
from app.schemas.common import Page
from app.services.audit import verify_chain

router = APIRouter(prefix="/audit", tags=["audit"])


@router.get("")
def list_audit(
    _: AdminUser,
    db: Db,
    action: Annotated[str | None, Query(max_length=64, pattern=r"^[A-Z_]+$")] = None,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 50,
) -> Page[AuditOut]:
    where = [AuditLog.action == action] if action else []
    rows = db.execute(
        select(AuditLog, User.name)
        .outerjoin(User, User.id == AuditLog.actor_id)
        .where(*where)
        .order_by(AuditLog.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    items = []
    for row, actor_name in rows:
        item = AuditOut.model_validate(row)
        item.actor_name = actor_name
        items.append(item)
    total = db.scalar(select(func.count()).select_from(AuditLog).where(*where)) or 0
    return Page(items=items, total=total, page=page, page_size=page_size)


@router.get("/verify")
def verify_audit(_: AdminUser, db: Db) -> AuditCheck:
    checked, broken = verify_chain(db)
    return AuditCheck(intact=broken is None, rows_checked=checked, first_broken_id=broken)
