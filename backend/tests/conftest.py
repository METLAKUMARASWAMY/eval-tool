import os
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session

from app.core import rate_limit
from app.core.database import session_factory
from app.core.security import hash_password
from app.main import create_app
from app.models import Hackathon, HackathonMember, Role, User

ORIGIN = "http://localhost:8088"
# Made-up passphrases for test accounts only.
PASSWORD = " ".join(["copper", "lantern", "orbit", "fifty"])
NEW_PASSWORD = " ".join(["violet", "harbor", "kettle", "ninety"])
_HASH = hash_password(PASSWORD)


@pytest.fixture(scope="session")
def superuser() -> Iterator[Engine]:
    engine = create_engine(os.environ["TEST_SUPERUSER_URL"])
    yield engine
    engine.dispose()


@pytest.fixture(autouse=True)
def clean(superuser: Engine) -> None:
    rate_limit.window.reset()
    rate_limit.login_backoff.reset()
    with superuser.begin() as db:
        # Only a superuser can skip the insert-only trigger. Used to reset between tests.
        db.execute(text("SET LOCAL session_replication_role = replica"))
        db.execute(
            text(
                "TRUNCATE users, auth_sessions, hackathons, hackathon_members, audit_log"
                " RESTART IDENTITY"
            )
        )


@pytest.fixture(scope="session")
def app() -> FastAPI:
    return create_app()


@pytest.fixture
def db() -> Iterator[Session]:
    with session_factory()() as session:
        yield session


@dataclass
class Browser:
    """A signed-in browser: keeps cookies and sends the CSRF header like the real page."""

    http: TestClient

    def request(self, method: str, path: str, **kwargs):
        headers = {"origin": ORIGIN, **kwargs.pop("headers", {})}
        if token := self.http.cookies.get("csrf_token"):
            headers.setdefault("x-csrf-token", token)
        return self.http.request(method, "/api/v1" + path, headers=headers, **kwargs)

    def get(self, path: str, **kwargs):
        return self.request("GET", path, **kwargs)

    def post(self, path: str, json: object = None, **kwargs):
        return self.request("POST", path, json=json, **kwargs)

    def patch(self, path: str, json: object = None, **kwargs):
        return self.request("PATCH", path, json=json, **kwargs)

    def login(self, email: str, password: str = PASSWORD):
        return self.post("/auth/login", {"email": email, "password": password})


@pytest.fixture
def browser(app: FastAPI) -> Callable[[], Browser]:
    return lambda: Browser(
        TestClient(app, base_url="https://localhost", raise_server_exceptions=False)
    )


@pytest.fixture
def make_user(db: Session) -> Callable[..., User]:
    def make(role: Role, email: str | None = None, **fields: object) -> User:
        email = email or f"{role.lower()}@example.com"
        user = User(name=f"{role} person", email=email, role=role, password_hash=_HASH, **fields)
        db.add(user)
        db.commit()
        return user

    return make


@pytest.fixture
def as_role(browser, make_user) -> Callable[..., tuple[Browser, UUID]]:
    def sign_in(role: Role, email: str | None = None) -> tuple[Browser, UUID]:
        user = make_user(role, email)
        client = browser()
        assert client.login(user.email).status_code == 200
        return client, user.id

    return sign_in


@pytest.fixture
def make_hackathon(db: Session) -> Callable[..., Hackathon]:
    def make(name: str, creator: UUID, members: tuple[UUID, ...] = ()) -> Hackathon:
        hackathon = Hackathon(name=name, problem_statement=f"Private to {name}", created_by=creator)
        db.add(hackathon)
        db.flush()
        db.add_all(HackathonMember(hackathon_id=hackathon.id, user_id=m) for m in members)
        db.commit()
        return hackathon

    return make
