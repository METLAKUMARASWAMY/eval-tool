"""Every endpoint against every role, including not signed in."""

from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.routing import APIRoute, iter_route_contexts

from app.models import Role
from tests.conftest import NEW_PASSWORD, PASSWORD

USER = {
    "name": "New Person",
    "email": "new@example.com",
    "role": "VIEWER",
    "temporary_password": NEW_PASSWORD,
}

# (method, path): (body, expected status for not signed in, Viewer, Reviewer, Admin)
# Viewer and Reviewer are assigned to {hackathon_id}.
MATRIX = {
    ("GET", "/api/v1/health"): (None, 200, 200, 200, 200),
    ("POST", "/api/v1/auth/login"): (
        {"email": "admin@example.com", "password": PASSWORD}, 200, 200, 200, 200,
    ),
    ("POST", "/api/v1/auth/refresh"): (None, 401, 200, 200, 200),
    ("POST", "/api/v1/auth/logout"): (None, 401, 204, 204, 204),
    ("GET", "/api/v1/auth/me"): (None, 401, 200, 200, 200),
    ("POST", "/api/v1/auth/password"): (
        {"current_password": PASSWORD, "new_password": NEW_PASSWORD}, 401, 200, 200, 200,
    ),
    ("GET", "/api/v1/users"): (None, 401, 403, 403, 200),
    ("POST", "/api/v1/users"): (USER, 401, 403, 403, 201),
    ("PATCH", "/api/v1/users/{user_id}"): ({"name": "Renamed"}, 401, 403, 403, 200),
    ("GET", "/api/v1/hackathons"): (None, 401, 200, 200, 200),
    ("GET", "/api/v1/hackathons/{hackathon_id}"): (None, 401, 200, 200, 200),
    ("GET", "/api/v1/audit"): (None, 401, 403, 403, 200),
    ("GET", "/api/v1/audit/verify"): (None, 401, 403, 403, 200),
}  # fmt: skip
ROLES = [None, Role.VIEWER, Role.REVIEWER, Role.ADMIN]


def test_every_endpoint_is_in_the_matrix(app: FastAPI):
    found = {
        (method, route.path)
        for route in iter_route_contexts(app.routes)
        if isinstance(route.route, APIRoute)
        for method in route.methods
    }
    assert found == set(MATRIX)


@pytest.mark.parametrize("role", ROLES, ids=lambda r: r or "not signed in")
@pytest.mark.parametrize("endpoint", MATRIX, ids=" ".join)
def test_endpoint_for_role(browser, make_user, make_hackathon, endpoint, role):
    users = {r: make_user(r) for r in Role}
    target = make_user(Role.VIEWER, "target@example.com")
    hackathon = make_hackathon(
        "Open Day", users[Role.ADMIN].id, (users[Role.VIEWER].id, users[Role.REVIEWER].id)
    )
    client = browser()
    if role:
        assert client.login(users[role].email).status_code == 200
    method, path = endpoint
    body, *expected = MATRIX[endpoint]
    path = path.removeprefix("/api/v1").format(user_id=target.id, hackathon_id=hackathon.id)
    kwargs = {"json": body} if body else {}
    assert client.request(method, path, **kwargs).status_code == expected[ROLES.index(role)]


@pytest.mark.parametrize("role", [Role.VIEWER, Role.REVIEWER])
def test_other_hackathons_are_invisible(as_role, make_user, make_hackathon, role):
    admin = make_user(Role.ADMIN)
    client, user_id = as_role(role)
    mine = make_hackathon("Mine", admin.id, (user_id,))
    other = make_hackathon("Other", admin.id)
    listed = client.get("/hackathons").json()
    assert [h["id"] for h in listed["items"]] == [str(mine.id)] and listed["total"] == 1
    hidden, missing = (client.get(f"/hackathons/{i}") for i in (other.id, uuid4()))
    assert hidden.status_code == missing.status_code == 404
    assert hidden.json()["error"]["message"] == missing.json()["error"]["message"]


def test_nobody_can_change_their_own_role(as_role):
    admin, admin_id = as_role(Role.ADMIN)
    viewer, viewer_id = as_role(Role.VIEWER)
    assert viewer.patch(f"/users/{viewer_id}", {"role": "ADMIN"}).status_code == 403
    assert admin.patch(f"/users/{admin_id}", {"role": "VIEWER"}).status_code == 403
    assert admin.patch(f"/users/{admin_id}", {"is_active": False}).status_code == 403


@pytest.mark.parametrize(
    "change",
    [
        {"password_hash": "x"},
        {"must_change_password": False},
        {"role": "OWNER"},
        {"email": "not-an-email"},
        {"name": ""},
        {"name": "x" * 121},
        {"name": "line\nbreak"},
    ],
)
def test_user_input_is_strict(as_role, change):
    admin, _ = as_role(Role.ADMIN)
    assert admin.post("/users", {**USER, **change}).status_code == 422


@pytest.mark.parametrize("query", ["page_size=101", "page=0", "page=x", "page_size=0"])
def test_page_size_is_limited(as_role, query):
    admin, _ = as_role(Role.ADMIN)
    assert admin.get(f"/users?{query}").status_code == 422


def test_sql_injection_text_is_just_text(as_role):
    admin, _ = as_role(Role.ADMIN)
    name = "x'); DROP TABLE users; --"
    assert admin.post("/users", {**USER, "name": name}).json()["name"] == name
    assert admin.get("/users").json()["total"] == 2
    assert admin.get("/audit?action=X' OR '1'='1").status_code == 422


def test_password_hash_is_never_returned(as_role):
    admin, _ = as_role(Role.ADMIN)
    created = admin.post("/users", USER)
    assert "argon2" not in created.text + admin.get("/users").text + admin.get("/audit").text
