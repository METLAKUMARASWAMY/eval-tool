import hashlib
import json
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import AuditHead, AuditLog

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


MAX_PROBLEMS = 50


@dataclass(frozen=True)
class Problem:
    """CHANGED: this entry is not what was written. GAP: something before it is missing or was
    replaced. END: the newest entries are missing."""

    kind: str
    entry_id: int


@dataclass(frozen=True)
class Check:
    entries: int
    problems: list[Problem]
    # The hash of the last entry. Written down elsewhere, it proves later that nothing changed.
    last_hash: str
    # Whether an entry number and hash from such a note are still true. None: nothing to compare.
    note_matches: bool | None = None


def verify_chain(db: Session, note: tuple[int, str] | None = None) -> Check:
    """Calculate every hash again and compare it with the chain and with the head."""
    head = db.execute(select(AuditHead.entries, AuditHead.last_id, AuditHead.last_hash)).one()
    expected, entries, last_id = GENESIS, 0, 0
    problems: list[Problem] = []
    matches = False if note else None
    # Entries that are written while this runs are after the head, so they are left out.
    query = select(AuditLog).where(AuditLog.id <= (head.last_id or 0)).order_by(AuditLog.id)
    for row in db.scalars(query.execution_options(yield_per=500)):
        entries, last_id = entries + 1, row.id
        if row.prev_hash != expected:
            problems.append(Problem("GAP", row.id))
        if _row_hash(row) != row.row_hash:
            problems.append(Problem("CHANGED", row.id))
        elif note == (entries, row.row_hash):
            matches = True
        expected = row.row_hash
    as_expected = head.entries == entries and head.last_hash == (expected if entries else None)
    # A gap in the middle also changes the number of entries. That is reported above already.
    if not as_expected and (head.last_id != last_id or not problems):
        problems.append(Problem("END", last_id))
    return Check(entries, problems[:MAX_PROBLEMS], expected, matches)
