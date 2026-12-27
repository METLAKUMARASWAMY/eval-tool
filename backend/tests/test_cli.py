from sqlalchemy import select

from app.cli.__main__ import create_admin
from app.models import AuditLog, User
from tests.conftest import PASSWORD


def test_first_admin_only_once(db, browser):
    assert "too common" in create_admin(db, "Asha", "asha@example.com", "password1234")
    assert "valid email" in create_admin(db, "Asha", "nope", PASSWORD)
    assert create_admin(db, "Asha", "Asha@example.com", PASSWORD) is None
    assert "already exists" in create_admin(db, "Ravi", "ravi@example.com", PASSWORD)
    assert db.scalars(select(User.email)).all() == ["asha@example.com"]
    assert db.scalars(select(AuditLog.action)).all() == ["FIRST_ADMIN_CREATED"]
    assert browser().login("asha@example.com").json()["role"] == "ADMIN"
