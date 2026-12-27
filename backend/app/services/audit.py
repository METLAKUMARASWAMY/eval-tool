import hashlib
import json
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import AuditLog

GENESIS = "0" * 64
_CHAIN_LOCK = 4_201_977  # Any fixed number; it makes audit writers take turns.


@dataclass(frozen=True)
class Actor:
    user_id: UUID | None = None
    ip: str | None = None
    request_id: str | None = None


def _row_hash(row: AuditLog) -> str:
    payload = {
        "prev": row.prev_hash,
        "at": row.at.astimezone(UTC).isoformat(timespec="microseconds"),
        "actor": str(row.actor_id) if row.actor_id else None,
        "action": row.action,
        "entity": row.entity,
        "entity_id": row.entity_id,
        "hackathon": str(row.hackathon_id) if row.hackathon_id else None,
        "before": row.before,
        "after": row.after,
        "reason": row.reason,
        "ip": row.ip,
        "request_id": row.request_id,
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(encoded.encode()).hexdigest()


def record(
    db: Session,
    actor: Actor,
    action: str,
    entity: str,
    entity_id: object = None,
    *,
    hackathon_id: UUID | None = None,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
    reason: str | None = None,
) -> None:
    """Add one row in the caller's transaction, so the change and its log commit together."""
    db.flush()
    db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": _CHAIN_LOCK})
    last = db.scalar(select(AuditLog.row_hash).order_by(AuditLog.id.desc()).limit(1))
    row = AuditLog(
        at=datetime.now(UTC),
        actor_id=actor.user_id,
        action=action,
        entity=entity,
        entity_id=str(entity_id) if entity_id is not None else None,
        hackathon_id=hackathon_id,
        before=before,
        after=after,
        reason=reason,
        ip=actor.ip,
        request_id=actor.request_id,
        prev_hash=last or GENESIS,
    )
    row.row_hash = _row_hash(row)
    db.add(row)
    db.flush()


def verify_chain(db: Session) -> tuple[int, int | None]:
    """Return how many rows were checked and the ID of the first broken row, if any."""
    expected, checked = GENESIS, 0
    query = select(AuditLog).order_by(AuditLog.id).execution_options(yield_per=500)
    for row in db.scalars(query):
        checked += 1
        if row.prev_hash != expected or _row_hash(row) != row.row_hash:
            return checked, row.id
        expected = row.row_hash
    return checked, None
