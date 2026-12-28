import ast
import os
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from sqlalchemy import create_engine, select, text
from sqlalchemy.exc import DBAPIError

from app.core.database import get_engine, session_factory
from app.models import AuditLog, Role
from app.services import audit


def _write(number: int) -> None:
    with session_factory()() as db:
        audit.record(db, audit.Actor(), "TEST", "thing", number, after={"n": number, "é": None})
        db.commit()


def test_chain_stays_whole_with_parallel_writers(db):
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(_write, range(40)))
    check = audit.verify_chain(db)
    assert (check.entries, check.problems) == (40, [])


def tamper(superuser, *changes: str) -> None:
    """Only a superuser of the database can do this at all."""
    with superuser.begin() as raw:
        raw.execute(text("SET LOCAL session_replication_role = replica"))
        for change in changes:
            raw.execute(text(change))


@pytest.mark.parametrize(
    ("change", "expected"),
    [
        ("UPDATE audit_log SET action = 'EDITED' WHERE id = 3", [("CHANGED", 3)]),
        ("UPDATE audit_log SET actor_id = NULL, after = '{}' WHERE id = 3", [("CHANGED", 3)]),
        ("UPDATE audit_log SET at = at - interval '1 day' WHERE id = 3", [("CHANGED", 3)]),
        ("UPDATE audit_log SET row_hash = repeat('a', 64) WHERE id = 3",
         [("CHANGED", 3), ("GAP", 4)]),
        ("DELETE FROM audit_log WHERE id = 3", [("GAP", 4)]),
        ("DELETE FROM audit_log WHERE id = 1", [("GAP", 2)]),
        ("DELETE FROM audit_log WHERE id = 6", [("END", 5)]),
        ("DELETE FROM audit_log WHERE id > 2", [("END", 2)]),
        ("DELETE FROM audit_log WHERE id IN (3, 6)", [("GAP", 4), ("END", 5)]),
        ("DELETE FROM audit_log", [("END", 0)]),
        ("UPDATE audit_log SET reason = 'x' WHERE id = 6", [("CHANGED", 6)]),
    ],
)  # fmt: skip
def test_changed_and_deleted_entries_are_found(as_role, superuser, change, expected):
    """Also when the newest entries are deleted, which a hash chain alone cannot see."""
    admin, _ = as_role(Role.ADMIN)  # Its sign-in is entry 1.
    for number in range(5):
        _write(number)
    good = admin.get("/audit/verify").json()
    assert (good["intact"], good["entries"], good["problems"]) == (True, 6, [])
    tamper(superuser, change)
    found = admin.get("/audit/verify").json()
    assert found["intact"] is False
    assert [(p["kind"], p["entry_id"]) for p in found["problems"]] == expected


def test_a_saved_code_finds_even_a_perfect_forgery(as_role, superuser, db):
    """Somebody with full control of the database can calculate the whole chain again. Only a
    code that was written down outside the database shows it."""
    admin, _ = as_role(Role.ADMIN)
    for number in range(5):
        _write(number)
    note = admin.get("/audit/verify").json()
    query = f"/audit/verify?entry={note['entries']}&code={note['last_hash']}"
    _write(6)  # New entries do not make an old code wrong.
    assert (admin.get(query).json()["intact"], admin.get(query).json()["note_matches"]) == (
        True, True,
    )  # fmt: skip
    rows = db.scalars(select(AuditLog).order_by(AuditLog.id)).all()
    previous, changes = audit.GENESIS, []
    for row in rows:
        row.action = "FORGED" if row.id == 3 else row.action
        row.prev_hash = previous
        previous = audit._row_hash(row)
        changes.append(
            f"UPDATE audit_log SET action = '{row.action}', prev_hash = '{row.prev_hash}',"
            f" row_hash = '{previous}' WHERE id = {row.id}"
        )
    db.rollback()
    tamper(superuser, *changes, f"UPDATE audit_head SET last_hash = '{previous}'")
    assert admin.get("/audit/verify").json()["intact"] is True  # The limit of the chain.
    found = admin.get(query).json()
    assert (found["intact"], found["note_matches"]) == (False, False)
    assert admin.get(f"/audit/verify?entry={note['entries']}").status_code == 422


def test_filters_of_the_audit_log(as_role):
    admin, _ = as_role(Role.ADMIN)
    made = [admin.post("/hackathons", {"name": n, "problem_statement": "x", "confirmed": True}).json()["id"]
            for n in ("One", "Two")]  # fmt: skip

    def seen(query: str) -> list[tuple[str, str | None]]:
        rows = admin.get(f"/audit?{query}").json()["items"]
        return [(r["action"], r["hackathon_name"]) for r in rows]

    assert seen(f"hackathon_id={made[0]}") == [("HACKATHON_CREATED", "One")]
    assert len(seen("action=HACKATHON_CREATED")) == 2
    assert len(seen("person=admin%20per")) == 3 and seen("person=nobody") == []
    assert seen("person=%25") == [] and seen("until=2020-01-01") == []
    assert len(seen("since=2020-01-01&until=9999-12-31")) == 3


@pytest.mark.parametrize(
    "statement",
    [
        "UPDATE audit_log SET action = 'X'",
        "DELETE FROM audit_log",
        "TRUNCATE audit_log",
        "UPDATE audit_head SET entries = 0",
        "DELETE FROM audit_head",
        "DROP TABLE audit_log",
        "ALTER TABLE audit_log DISABLE TRIGGER ALL",
        "DELETE FROM users",
        "CREATE TABLE extra (id int)",
    ],
)
def test_app_database_user_has_minimum_rights(statement):
    _write(1)
    denied = pytest.raises(DBAPIError, match=r"permission denied|must be owner")
    with denied, get_engine().begin() as db:
        db.execute(text(statement))


@pytest.mark.parametrize(
    "statement", ["UPDATE audit_log SET action = 'X'", "DELETE FROM audit_log"]
)
def test_even_the_table_owner_cannot_change_audit_rows(statement):
    _write(1)
    owner = create_engine(os.environ["MIGRATION_DATABASE_URL"])
    with pytest.raises(DBAPIError, match="insert-only"), owner.begin() as db:
        db.execute(text(statement))
    owner.dispose()


def test_role_change_records_who_what_and_values(as_role):
    admin, admin_id = as_role(Role.ADMIN)
    _, viewer_id = as_role(Role.VIEWER)
    admin.patch(f"/users/{viewer_id}", {"role": "REVIEWER"})
    row = admin.get("/audit?action=ROLE_CHANGED").json()["items"][0]
    assert (row["actor_id"], row["entity_id"]) == (str(admin_id), str(viewer_id))
    assert (row["before"], row["after"]) == ({"role": "VIEWER"}, {"role": "REVIEWER"})
    assert row["actor_name"] == "ADMIN person" and row["at"]


def test_the_screen_has_words_for_every_recorded_action():
    """Reads the code: every action that is written to the log has a label on the screen."""
    root = Path(__file__).parents[2]
    names = set()
    for file in (root / "backend/app").rglob("*.py"):
        for node in ast.walk(ast.parse(file.read_text())):
            called = isinstance(node, ast.Call) and getattr(
                node.func, "attr", getattr(node.func, "id", "")
            ) in ("record", "_record", "_record_member")
            chosen = isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") == "action"
            if called or chosen:
                parts = node.args if isinstance(node, ast.Call) else [node.value]
                for part in parts:
                    names |= {
                        c.value
                        for c in ast.walk(part)
                        if isinstance(c, ast.Constant) and re.fullmatch("[A-Z_]{5,}", str(c.value))
                    }
    source = (root / "frontend/src/features/audit/actions.ts").read_text()
    labels = set(re.findall(r"^  ([A-Z_]+): ", source, re.M))
    assert len(names) > 35
    assert names - labels - {"HACKATHON_"} == set()
