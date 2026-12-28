import logging
import statistics
import time
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import jwt
import pytest
from sqlalchemy import select, text, update

from app.core.config import get_settings
from app.core.security import decode_access_token
from app.models import AuditLog, AuthSession, Role, User
from tests.conftest import NEW_PASSWORD, ORIGIN, PASSWORD


def test_passwords_use_argon2id(make_user):
    assert make_user(Role.ADMIN).password_hash.startswith("$argon2id$")


def test_login_sets_protected_cookies_and_returns_no_token(browser, make_user):
    make_user(Role.ADMIN)
    response = browser().login("ADMIN@example.com")
    assert response.status_code == 200
    assert response.json().keys() == {"id", "name", "email", "role", "must_change_password"}
    cookies = {c.split("=")[0]: c for c in response.headers.get_list("set-cookie")}
    for name in ("access_token", "refresh_token"):
        for flag in ("HttpOnly", "Secure", "SameSite=strict"):
            assert flag in cookies[name]
    assert "Secure" in cookies["csrf_token"] and "SameSite=strict" in cookies["csrf_token"]


def test_wrong_email_wrong_password_and_disabled_look_the_same(browser, make_user):
    make_user(Role.VIEWER)
    make_user(Role.VIEWER, "off@example.com", is_active=False)
    replies = [
        browser().login("viewer@example.com", "wrong"),
        browser().login("nobody@example.com", "wrong"),
        browser().login("off@example.com"),
    ]
    assert {r.status_code for r in replies} == {401}
    assert len({(r.json()["error"]["code"], r.json()["error"]["message"]) for r in replies}) == 1


def test_wrong_email_and_wrong_password_take_similar_time(browser, make_user, monkeypatch):
    make_user(Role.VIEWER)
    monkeypatch.setattr("app.api.auth.window.check", lambda *a: None)
    monkeypatch.setattr("app.api.auth.login_backoff.check", lambda *a: None)
    client = browser()

    def median(email: str) -> float:
        times = []
        for _ in range(15):
            start = time.perf_counter()
            client.login(email, "wrong")
            times.append(time.perf_counter() - start)
        return statistics.median(times)

    known, unknown = median("viewer@example.com"), median("nobody@example.com")
    assert 0.6 < known / unknown < 1.67


def _forge(claims: dict, key: str | None = None, algorithm: str = "HS256") -> str:
    settings = get_settings()
    now = datetime.now(UTC)
    base = {
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "iat": now,
        "exp": now + timedelta(minutes=5),
    }
    return jwt.encode(
        {**base, **claims},
        settings.jwt_secret.get_secret_value() if key is None else key,
        algorithm=algorithm,
    )


@pytest.mark.parametrize(
    ("change", "key", "algorithm"),
    [
        ({}, "another-signing-key-that-is-long-enough", "HS256"),
        ({}, "", "none"),
        ({}, None, "HS512"),
        ({"iss": "someone-else"}, None, "HS256"),
        ({"aud": "another-app"}, None, "HS256"),
        ({"exp": datetime(2020, 1, 1, tzinfo=UTC)}, None, "HS256"),
        ({"sid": str(uuid4())}, None, "HS256"),
        ({"sub": "not-a-uuid"}, None, "HS256"),
    ],
    ids=["wrong key", "alg none", "other alg", "issuer", "audience", "expired", "session", "sub"],
)
def test_forged_tokens_are_refused(as_role, change, key, algorithm):
    client, user_id = as_role(Role.ADMIN)
    real = decode_access_token(client.http.cookies["access_token"])
    good = {"sub": str(user_id), "sid": real["sid"]}
    client.http.cookies.clear()
    client.http.cookies.set("access_token", _forge(good))
    assert client.get("/auth/me").status_code == 200  # The helper itself builds a valid token.
    client.http.cookies.clear()
    client.http.cookies.set("access_token", _forge({**good, **change}, key, algorithm))
    assert client.get("/auth/me").status_code == 401


def test_logout_ends_the_session_even_if_the_token_was_copied(as_role):
    client, _ = as_role(Role.VIEWER)
    stolen = client.http.cookies["access_token"]
    assert client.post("/auth/logout").status_code == 204
    assert not client.http.cookies
    client.http.cookies.set("access_token", stolen)
    assert client.get("/auth/me").status_code == 401


def test_password_change_ends_other_sessions(as_role, browser):
    here, _ = as_role(Role.VIEWER)
    elsewhere = browser()
    elsewhere.login("viewer@example.com")
    body = {"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    assert here.post("/auth/password", body).status_code == 200
    assert here.get("/auth/me").status_code == 200
    assert elsewhere.get("/auth/me").status_code == 401
    assert elsewhere.post("/auth/refresh").status_code == 401
    assert browser().login("viewer@example.com").status_code == 401
    assert browser().login("viewer@example.com", NEW_PASSWORD).status_code == 200


@pytest.mark.parametrize(
    "change", [{"role": "REVIEWER"}, {"is_active": False}, {"temporary_password": NEW_PASSWORD}]
)
def test_admin_changes_end_the_users_sessions(as_role, change):
    admin, _ = as_role(Role.ADMIN)
    viewer, viewer_id = as_role(Role.VIEWER)
    assert viewer.get("/auth/me").status_code == 200
    assert admin.patch(f"/users/{viewer_id}", change).status_code == 200
    assert viewer.get("/auth/me").status_code == 401
    assert viewer.post("/auth/refresh").status_code == 401


def test_refresh_rotates_and_a_stolen_old_token_ends_the_session(as_role, db):
    client, user_id = as_role(Role.VIEWER)
    old = client.http.cookies["refresh_token"]
    assert client.post("/auth/refresh").status_code == 200
    current = client.http.cookies["refresh_token"]
    assert current != old

    def send(token: str) -> int:
        client.http.cookies.delete("refresh_token")
        client.http.cookies.set("refresh_token", token)
        return client.post("/auth/refresh").status_code

    assert send(old) == 401  # Two tabs at once: refused, but the session survives.
    assert client.get("/auth/me").status_code == 200
    db.execute(update(AuthSession).values(rotated_at=datetime.now(UTC) - timedelta(minutes=1)))
    db.commit()
    assert send(old) == 401  # Used later: treated as stolen.
    assert client.get("/auth/me").status_code == 401
    assert send(current) == 401
    actions = db.scalars(select(AuditLog.action).where(AuditLog.actor_id == user_id)).all()
    assert "SESSION_REVOKED" in actions


def test_expired_session_cannot_be_refreshed(as_role, db):
    client, _ = as_role(Role.VIEWER)
    db.execute(update(AuthSession).values(expires_at=datetime.now(UTC) - timedelta(seconds=1)))
    db.commit()
    assert client.post("/auth/refresh").status_code == 401
    assert client.get("/auth/me").status_code == 401


def test_only_hashes_of_refresh_tokens_are_stored(as_role, db):
    client, _ = as_role(Role.VIEWER)
    stored = str(db.execute(text("SELECT * FROM auth_sessions")).all())
    assert client.http.cookies["refresh_token"] not in stored


def test_csrf_and_origin_are_checked(as_role, browser, make_user):
    admin, _ = as_role(Role.ADMIN)
    victim = make_user(Role.VIEWER)
    path, body = f"/users/{victim.id}", {"name": "Changed"}
    assert admin.patch(path, body, headers={"x-csrf-token": ""}).status_code == 403
    assert admin.patch(path, body, headers={"x-csrf-token": "0" * 64}).status_code == 403
    assert admin.patch(path, body, headers={"origin": "https://evil.example"}).status_code == 403
    assert admin.post("/auth/refresh", headers={"x-csrf-token": ""}).status_code == 403
    assert admin.post("/auth/logout", headers={"x-csrf-token": ""}).status_code == 403
    evil_login = browser().post(
        "/auth/login",
        {"email": "admin@example.com", "password": PASSWORD},
        headers={"origin": "https://evil.example"},
    )
    assert evil_login.status_code == 403
    other, _ = as_role(Role.ADMIN, "second@example.com")
    token = other.http.cookies["csrf_token"]
    assert admin.patch(path, body, headers={"x-csrf-token": token}).status_code == 403
    assert admin.patch(path, body).status_code == 200


def test_temporary_password_must_be_changed_first(browser, make_user):
    make_user(Role.ADMIN, must_change_password=True)
    client = browser()
    assert client.login("admin@example.com").json()["must_change_password"] is True
    blocked = client.get("/users")
    assert blocked.status_code == 403
    assert blocked.json()["error"]["code"] == "PASSWORD_CHANGE_REQUIRED"
    body = {"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    assert client.post("/auth/password", body).status_code == 200
    assert client.get("/users").status_code == 200


@pytest.mark.parametrize(
    "password", ["short", "password1234", "123456789012", "viewer person", PASSWORD]
)
def test_weak_or_reused_passwords_are_refused(as_role, password):
    client, _ = as_role(Role.VIEWER)
    body = {"current_password": PASSWORD, "new_password": password}
    response = client.post("/auth/password", body)
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "WEAK_PASSWORD"


def test_sixth_login_in_a_minute_gets_429(browser):
    client = browser()
    codes = [client.login(f"person{i}@example.com", "x").status_code for i in range(6)]
    assert codes == [401] * 5 + [429]
    assert int(client.login("a@example.com", "x").headers["retry-after"]) >= 1


@pytest.mark.parametrize("email", ["viewer@example.com", "nobody@example.com"])
def test_repeated_failures_slow_down_known_and_unknown_emails(
    browser, make_user, monkeypatch, email
):
    make_user(Role.VIEWER)
    monkeypatch.setattr("app.api.auth.window.check", lambda *a: None)
    client = browser()
    assert [client.login(email, "x").status_code for _ in range(6)] == [401] * 5 + [429]
    assert client.login(email).status_code == 429  # Even the right password has to wait.


def test_secrets_never_reach_logs_errors_or_audit(browser, make_user, db, caplog):
    make_user(Role.VIEWER)
    caplog.set_level(logging.DEBUG)
    client = browser()
    client.login("viewer@example.com", "my-typo-password-1")
    client.login("viewer@example.com")
    bad = client.post("/auth/login", {"email": "a@example.com", "password": ["leaky-value"]})
    assert bad.status_code == 422 and "leaky-value" not in bad.text
    written = caplog.text + str(db.execute(text("SELECT * FROM audit_log")).all())
    cookies = client.http.cookies
    for secret in (
        PASSWORD,
        "my-typo-password-1",
        "leaky-value",
        cookies["access_token"],
        cookies["refresh_token"],
        get_settings().jwt_secret.get_secret_value(),
    ):
        assert secret not in written
    assert "/api/v1/auth/login" in caplog.text


def test_login_and_failure_are_audited(browser, make_user, db):
    user = make_user(Role.VIEWER)
    client = browser()
    client.login("viewer@example.com", "x")
    client.login("viewer@example.com")
    client.post("/auth/logout")
    rows = db.execute(select(AuditLog.action, AuditLog.entity_id).order_by(AuditLog.id)).all()
    assert rows == [(a, str(user.id)) for a in ("LOGIN_FAILED", "LOGIN", "LOGOUT")]
    assert db.scalar(select(User.id)) == user.id
    assert ORIGIN  # The browser helper always sends an allowed origin.


def test_two_admins_cannot_turn_each_other_off_at_the_same_moment(as_role, db, monkeypatch):
    """Both requests are held after the sign-in check, which is the worst possible moment."""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier, BrokenBarrierError

    from app.api import users

    (first, one), (second, two) = (as_role(Role.ADMIN, f"{n}@example.com") for n in "ab")
    barrier, original = Barrier(2), users.audit.record

    def slow(*args, **kwargs):
        with suppress(BrokenBarrierError):
            barrier.wait(timeout=1.5)
        original(*args, **kwargs)

    monkeypatch.setattr(users.audit, "record", slow)
    with ThreadPoolExecutor(2) as pool:
        replies = [
            pool.submit(first.patch, f"/users/{two}", {"is_active": False}),
            pool.submit(second.patch, f"/users/{one}", {"role": "VIEWER"}),
        ]
        codes = sorted(r.result().status_code for r in replies)
    query = "SELECT count(*) FROM users WHERE role = 'ADMIN' AND is_active"
    assert (db.scalar(text(query)), codes) == (1, [200, 401])
