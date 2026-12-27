import os
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError

from app.core.database import get_engine, session_factory
from app.models import Role
from app.services import audit


def _write(number: int) -> None:
    with session_factory()() as db:
        audit.record(db, audit.Actor(), "TEST", "thing", number, after={"n": number, "é": None})
        db.commit()


def test_chain_stays_whole_with_parallel_writers(db):
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(_write, range(40)))
    assert audit.verify_chain(db) == (40, None)


@pytest.mark.parametrize(
    "change",
    [
        "UPDATE audit_log SET action = 'EDITED' WHERE id = 3",
        "DELETE FROM audit_log WHERE id = 3",
        "UPDATE audit_log SET actor_id = NULL, after = '{}' WHERE id = 3",
    ],
)
def test_tampering_by_a_superuser_is_detected(as_role, superuser, change):
    admin, _ = as_role(Role.ADMIN)
    for number in range(5):
        _write(number)
    assert admin.get("/audit/verify").json()["intact"] is True
    with superuser.begin() as raw:
        raw.execute(text("SET LOCAL session_replication_role = replica"))
        raw.execute(text(change))
    result = admin.get("/audit/verify").json()
    assert result["intact"] is False and result["first_broken_id"] in (3, 4)


@pytest.mark.parametrize(
    "statement",
    [
        "UPDATE audit_log SET action = 'X'",
        "DELETE FROM audit_log",
        "TRUNCATE audit_log",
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
