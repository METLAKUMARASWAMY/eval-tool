import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.middleware import SECURITY_HEADERS, client_ip
from app.main import create_app
from app.models import Role
from tests.conftest import ORIGIN, Browser
from tests.test_config import GOOD


@pytest.mark.parametrize("path", ["/health", "/auth/me", "/nope"])
def test_security_headers_on_every_reply(browser, path):
    response = browser().get(path)
    for name, value in SECURITY_HEADERS.items():
        assert response.headers[name] == value
    assert len(response.headers["x-request-id"]) == 32
    assert "server" not in response.headers


def test_cors_allows_only_our_origin(browser):
    def preflight(origin: str):
        headers = {"origin": origin, "access-control-request-method": "PATCH"}
        return browser().request("OPTIONS", "/users", headers=headers)

    allowed = preflight(ORIGIN)
    assert allowed.headers["access-control-allow-origin"] == ORIGIN
    assert allowed.headers["access-control-allow-credentials"] == "true"
    for origin in ("https://evil.example", "null", ORIGIN + ".evil.example"):
        assert "access-control-allow-origin" not in preflight(origin).headers


def test_101st_request_in_a_minute_gets_429(browser):
    client = browser()
    codes = [client.get("/auth/me").status_code for _ in range(101)]
    assert codes == [401] * 100 + [429]
    assert int(client.get("/auth/me").headers["retry-after"]) >= 1


def test_user_limit_applies_across_ip_addresses(app, make_user, monkeypatch):
    make_user(Role.VIEWER)
    monkeypatch.setattr(get_settings(), "trusted_proxies", ["10.9.9.9/32"])
    http = TestClient(app, base_url="https://localhost", client=("10.9.9.9", 1))
    client = Browser(http)
    client.login("viewer@example.com")
    codes = [
        client.get("/auth/me", headers={"x-real-ip": f"192.0.2.{i % 50}"}).status_code
        for i in range(101)
    ]
    assert codes == [200] * 100 + [429]


def test_forwarded_ip_is_trusted_only_from_our_proxy():
    trusted = ["10.9.9.9/32"]
    assert client_ip("10.9.9.9", "192.0.2.7", trusted) == "192.0.2.7"
    assert client_ip("198.51.100.1", "192.0.2.7", trusted) == "198.51.100.1"
    assert client_ip("10.9.9.9", "not-an-ip", trusted) == "10.9.9.9"
    assert client_ip("10.9.9.9", None, trusted) == "10.9.9.9"


def test_large_bodies_are_refused_with_or_without_a_length_header(browser):
    big = b"x" * (get_settings().max_request_bytes + 1)
    assert browser().request("POST", "/auth/login", content=big).status_code == 413
    chunks = (big[i : i + 65536] for i in range(0, len(big), 65536))
    assert browser().request("POST", "/auth/login", content=chunks).status_code == 413


def test_unexpected_errors_hide_details(as_role, monkeypatch, caplog):
    admin, _ = as_role(Role.ADMIN)

    def explode(*_):
        raise RuntimeError("internal detail /srv/app")

    monkeypatch.setattr("app.api.audit.verify_chain", explode)
    response = admin.get("/audit/verify")
    assert response.status_code == 500
    assert "internal detail" not in response.text and "Traceback" not in response.text
    assert response.json()["error"]["request_id"] == response.headers["x-request-id"]
    assert response.headers["x-content-type-options"] == "nosniff"
    assert "internal detail" in caplog.text  # Kept in the server log only.


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", "/users?search=a%00b", None),
        ("GET", "/search?q=%00", None),
        ("GET", "/audit?person=%00", None),
        ("POST", f"/queue/jobs/{2**63}/retry", None),
        ("POST", "/auth/login", {"email": "a\x00b", "password": "hidden words here"}),
    ],
)
def test_values_the_database_cannot_hold_are_refused(as_role, caplog, method, path, body):
    admin, _ = as_role(Role.ADMIN)
    reply = admin.request(method, path, json=body)
    assert (reply.status_code, reply.json()["error"]["code"]) == (422, "INVALID_INPUT")
    assert "hidden words" not in caplog.text and "SELECT" not in caplog.text


def test_docs_are_off_in_production(monkeypatch):
    for key, value in GOOD.items():
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()
    try:
        client = TestClient(create_app(), base_url="https://localhost")
        for path in ("/docs", "/redoc", "/openapi.json", "/api/v1/openapi.json"):
            assert client.get(path).status_code == 404
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
