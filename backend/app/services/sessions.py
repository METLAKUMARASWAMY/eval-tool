from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_token, new_refresh_token
from app.models import AuthSession, User

# Two tabs can refresh at the same moment. Within this time, an old token is refused
# but not treated as stolen.
REUSE_GRACE = timedelta(seconds=10)


def start_session(db: Session, user: User) -> tuple[AuthSession, str]:
    token = new_refresh_token()
    row = AuthSession(
        user_id=user.id,
        token_hash=hash_token(token),
        expires_at=datetime.now(UTC) + timedelta(days=get_settings().refresh_token_days),
    )
    db.add(row)
    db.flush()
    return row, token


def find_session(db: Session, token: str) -> tuple[AuthSession | None, bool]:
    """Return the live session for a refresh token and whether the token is the current one."""
    if not token:
        return None, False
    digest = hash_token(token)
    row = db.scalar(
        select(AuthSession)
        .where(or_(AuthSession.token_hash == digest, AuthSession.previous_token_hash == digest))
        .with_for_update()
    )
    if row is None or row.revoked_at is not None or row.expires_at <= datetime.now(UTC):
        return None, False
    return row, row.token_hash == digest


def rotate(row: AuthSession) -> str:
    token = new_refresh_token()
    row.previous_token_hash, row.token_hash = row.token_hash, hash_token(token)
    row.rotated_at = datetime.now(UTC)
    return token


def reused_after_grace(row: AuthSession) -> bool:
    return row.rotated_at is not None and datetime.now(UTC) - row.rotated_at > REUSE_GRACE


def revoke(row: AuthSession, reason: str) -> None:
    row.revoked_at, row.revoked_reason = datetime.now(UTC), reason


def revoke_all(db: Session, user_id: UUID, reason: str) -> None:
    db.execute(
        update(AuthSession)
        .where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
        .values(revoked_at=datetime.now(UTC), revoked_reason=reason)
    )
