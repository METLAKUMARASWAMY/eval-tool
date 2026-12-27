from collections.abc import Sequence
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import AdminUser, Db
from app.core.errors import AppError, forbidden, not_found
from app.core.security import hash_password, password_problem
from app.models import Hackathon, HackathonMember, Role, User
from app.schemas.access import HackathonName, UserCreate, UserOut, UserUpdate
from app.schemas.common import Page
from app.services import audit, sessions

router = APIRouter(prefix="/users", tags=["users"])


def _checked_hash(password: str, name: str, email: str) -> str:
    if problem := password_problem(password, [name, email]):
        raise AppError(400, "WEAK_PASSWORD", problem)
    return hash_password(password)


def _out(db: Session, users: Sequence[User]) -> list[UserOut]:
    items = [UserOut.model_validate(user) for user in users]
    people = {item.id: item for item in items if item.role != Role.ADMIN}
    rows = db.execute(
        select(HackathonMember.user_id, Hackathon.id, Hackathon.name)
        .join(Hackathon, Hackathon.id == HackathonMember.hackathon_id)
        .where(HackathonMember.user_id.in_(people))
        .order_by(Hackathon.name)
    )
    for user_id, hackathon_id, name in rows:
        people[user_id].hackathons.append(HackathonName(id=hackathon_id, name=name))
    return items


@router.get("")
def list_users(
    _: AdminUser,
    db: Db,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 25,
) -> Page[UserOut]:
    rows = db.scalars(
        select(User).order_by(User.name, User.id).offset((page - 1) * page_size).limit(page_size)
    ).all()
    return Page(
        items=_out(db, rows),
        total=db.scalar(select(func.count()).select_from(User)) or 0,
        page=page,
        page_size=page_size,
    )


@router.post("", status_code=201)
def create_user(body: UserCreate, admin: AdminUser, db: Db) -> UserOut:
    if db.scalar(select(User.id).where(User.email == body.email)):
        raise AppError(409, "EMAIL_IN_USE", "An account with this email already exists.")
    user = User(
        name=body.name,
        email=body.email,
        role=body.role,
        password_hash=_checked_hash(
            body.temporary_password.get_secret_value(), body.name, body.email
        ),
        must_change_password=True,
    )
    db.add(user)
    db.flush()
    after = {"name": user.name, "email": user.email, "role": user.role}
    audit.record(db, admin.actor, "USER_CREATED", "user", user.id, after=after)
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.patch("/{user_id}")
def update_user(user_id: UUID, body: UserUpdate, admin: AdminUser, db: Db) -> UserOut:
    user = db.scalar(select(User).where(User.id == user_id).with_for_update())
    if user is None:
        raise not_found("user")
    if user.id == admin.user.id and body.model_fields_set - {"name"}:
        raise forbidden("Ask another Admin to change your role, status or password.")

    before: dict[str, object] = {}
    after: dict[str, object] = {}
    for field in ("name", "role", "is_active"):
        new = getattr(body, field)
        if new is not None and new != getattr(user, field):
            before[field], after[field] = getattr(user, field), new
            setattr(user, field, new)
    if before:
        action = "ROLE_CHANGED" if "role" in after else "USER_UPDATED"
        audit.record(db, admin.actor, action, "user", user.id, before=before, after=after)
    if body.temporary_password is not None:
        password = body.temporary_password.get_secret_value()
        user.password_hash = _checked_hash(password, user.name, user.email)
        user.must_change_password = True
        audit.record(db, admin.actor, "PASSWORD_RESET", "user", user.id)
    if body.temporary_password is not None or after.keys() & {"role", "is_active"}:
        sessions.revoke_all(db, user.id, "ACCOUNT_CHANGED")
    db.commit()
    return _out(db, [user])[0]
