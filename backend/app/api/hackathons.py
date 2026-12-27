from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import func, select

from app.api.deps import CurrentUser, Db, MemberHackathon
from app.models import Hackathon, HackathonMember, Role
from app.schemas.access import HackathonDetail, HackathonOut
from app.schemas.common import Page

router = APIRouter(prefix="/hackathons", tags=["hackathons"])


@router.get("")
def list_hackathons(
    identity: CurrentUser,
    db: Db,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 25,
) -> Page[HackathonOut]:
    query = select(Hackathon)
    if identity.user.role != Role.ADMIN:
        query = query.join(HackathonMember).where(HackathonMember.user_id == identity.user.id)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = db.scalars(
        query.order_by(Hackathon.created_at.desc(), Hackathon.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    return Page(
        items=[HackathonOut.model_validate(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/{hackathon_id}")
def get_hackathon(hackathon: MemberHackathon) -> HackathonDetail:
    return HackathonDetail.model_validate(hackathon)
