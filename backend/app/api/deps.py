"""Every access rule lives here, so routes cannot invent their own."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.errors import AppError, forbidden, not_found, unauthenticated
from app.core.rate_limit import window
from app.core.security import csrf_matches, decode_access_token
from app.models import AuthSession, Hackathon, HackathonMember, Role, User
from app.services.audit import Actor

ACCESS_COOKIE = "access_token"
REFRESH_COOKIE = "refresh_token"
CSRF_COOKIE = "csrf_token"
CSRF_HEADER = "x-csrf-token"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

Db = Annotated[Session, Depends(get_db)]


@dataclass(frozen=True)
class Identity:
    user: User
    session_id: UUID
    actor: Actor


def check_origin(request: Request) -> None:
    """Browsers send Origin on every state-changing request. Reject other sites."""
    origin = request.headers.get("origin")
    if origin is not None and origin not in get_settings().cors_origins:
        raise forbidden("This request came from a site that is not allowed.")


def check_csrf(request: Request, session_id: UUID) -> None:
    check_origin(request)
    if not csrf_matches(session_id, request.headers.get(CSRF_HEADER)):
        raise AppError(403, "CSRF_FAILED", "Your session needs a refresh. Reload and try again.")


def actor_for(request: Request, user_id: UUID | None) -> Actor:
    return Actor(user_id, request.state.client_ip, request.state.request_id)


def signed_in(request: Request, db: Db) -> Identity:
    """Signed in, but possibly still using a temporary password."""
    claims = decode_access_token(request.cookies.get(ACCESS_COOKIE, ""))
    if claims is None:
        raise unauthenticated()
    try:
        user_id, session_id = UUID(claims["sub"]), UUID(claims["sid"])
    except (ValueError, TypeError, AttributeError):
        raise unauthenticated() from None
    # Read the session and role from the database every time, so logout, role changes
    # and disabled accounts take effect at once.
    user = db.scalar(
        select(User)
        .join(AuthSession, AuthSession.user_id == User.id)
        .where(
            User.id == user_id,
            User.is_active,
            AuthSession.id == session_id,
            AuthSession.revoked_at.is_(None),
            AuthSession.expires_at > datetime.now(UTC),
        )
    )
    if user is None:
        raise unauthenticated()
    if not request.state.is_upload:  # Uploads have their own limit per hour.
        window.check(f"user:{user.id}", get_settings().rate_limit_api_per_minute, 60)
    if request.method not in SAFE_METHODS:
        check_csrf(request, session_id)
    return Identity(user, session_id, actor_for(request, user.id))


SignedIn = Annotated[Identity, Depends(signed_in)]


def current_identity(identity: SignedIn) -> Identity:
    if identity.user.must_change_password:
        raise AppError(
            403, "PASSWORD_CHANGE_REQUIRED", "Choose your own password before you continue."
        )
    return identity


CurrentUser = Annotated[Identity, Depends(current_identity)]


def require_admin(identity: CurrentUser) -> Identity:
    if identity.user.role != Role.ADMIN:
        raise forbidden()
    return identity


AdminUser = Annotated[Identity, Depends(require_admin)]


def hackathon_for_member(hackathon_id: UUID, identity: CurrentUser, db: Db) -> Hackathon:
    """Admins see every hackathon. Others get 404 unless they are assigned to it."""
    query = select(Hackathon).where(Hackathon.id == hackathon_id)
    if identity.user.role != Role.ADMIN:
        query = query.join(HackathonMember).where(HackathonMember.user_id == identity.user.id)
    hackathon = db.scalar(query)
    if hackathon is None:
        raise not_found("hackathon")
    return hackathon


MemberHackathon = Annotated[Hackathon, Depends(hackathon_for_member)]


def hackathon_for_admin(hackathon: MemberHackathon, _: AdminUser) -> Hackathon:
    return hackathon


def hackathon_for_reviewer(hackathon: MemberHackathon, identity: CurrentUser) -> Hackathon:
    if identity.user.role not in (Role.ADMIN, Role.REVIEWER):
        raise forbidden()
    return hackathon


AdminHackathon = Annotated[Hackathon, Depends(hackathon_for_admin)]
ReviewerHackathon = Annotated[Hackathon, Depends(hackathon_for_reviewer)]


def lock_hackathon(db: Session, hackathon: Hackathon) -> None:
    """Take the lock and read the newest values. Every change to projects goes through it."""
    db.refresh(hackathon, with_for_update=True)
