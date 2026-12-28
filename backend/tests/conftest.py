import io
import os
import shutil
import zipfile
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote
from uuid import UUID

import pytest
from fake_llm import FakeLlm
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session

from app.core import rate_limit
from app.core.config import get_core_settings, get_settings
from app.core.database import session_factory
from app.core.security import hash_password
from app.main import create_app
from app.models import Hackathon, HackathonMember, ProblemVersion, Role, User
from app.worker import reader, stages

SAMPLES = Path(__file__).parents[2] / "samples"
ORIGIN = "http://localhost:8088"
# Made-up passphrases for test accounts only.
PASSWORD = " ".join(["copper", "lantern", "orbit", "fifty"])
NEW_PASSWORD = " ".join(["violet", "harbor", "kettle", "ninety"])
_HASH = hash_password(PASSWORD)


def uploads_folder() -> Path:
    return get_core_settings().data_dir / "uploads"


def make_zip(files: dict[str, str | bytes]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path, content in files.items():
            info = zipfile.ZipInfo("x", (2026, 1, 1, 0, 0, 0))
            info.filename = path  # Set later, so Python does not clean unsafe paths.
            info.compress_type, info.external_attr = zipfile.ZIP_DEFLATED, 0o644 << 16
            archive.writestr(info, content)
    return buffer.getvalue()


def sample(name: str) -> bytes:
    return (SAMPLES / f"{name}.zip").read_bytes()


def project(word: str) -> bytes:
    """A small project that is unlike any other word's project."""
    calls = "\n".join(f"    out.{word}_{n}(data.{word}{n * 7}, {n})" for n in range(40))
    return make_zip({"README.md": f"# {word}", "main.py": f"def run(out, data):\n{calls}\n"})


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
                "TRUNCATE users, auth_sessions, hackathons, hackathon_members, audit_log, rubrics,"
                " rubric_criteria, submissions, packed_files, jobs, job_events, queue_state,"
                " plagiarism_checks, plagiarism_matches, plagiarism_decisions, model_runs,"
                " criterion_scores, verifications, llm_usage, manual_reviews, manual_review_criteria,"
                " review_reports, similar_pairs, problem_versions, problem_files,"
                " problem_version_files, gold_samples, calibration_runs, calibration_results"
                " RESTART IDENTITY"
            )
        )
        db.execute(text("INSERT INTO queue_state (id) VALUES (1)"))
        db.execute(text("UPDATE audit_head SET entries = 0, last_id = NULL, last_hash = NULL"))
    shutil.rmtree(uploads_folder(), ignore_errors=True)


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

    def put(self, path: str, json: object = None, **kwargs):
        return self.request("PUT", path, json=json, **kwargs)

    def delete(self, path: str, **kwargs):
        return self.request("DELETE", path, **kwargs)

    def upload(self, hackathon_id, team: str, data: bytes, name: str = "p.zip", query: str = ""):
        headers = {"x-team-name": quote(team), "x-file-name": quote(name)}
        path = f"/hackathons/{hackathon_id}/submissions{query}"
        return self.request("POST", path, content=data, headers=headers)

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
        hackathon = Hackathon(name=name, created_by=creator)
        db.add(hackathon)
        db.flush()
        db.add(
            ProblemVersion(
                hackathon_id=hackathon.id, version=1, text=f"Private to {name}", saved_by=creator
            )
        )
        db.add_all(HackathonMember(hackathon_id=hackathon.id, user_id=m) for m in members)
        db.commit()
        return hackathon

    return make


@pytest.fixture
def work(monkeypatch) -> Callable[[], int]:
    """Do every waiting job now. The separate process has its own tests in test_worker.py."""
    for module in (stages, reader):
        monkeypatch.setattr(module, "run_limited", lambda function, *args, **_: function(*args))

    def run() -> int:
        done = 0
        while reader.read_one(session_factory()) or stages.run_one(session_factory()):
            done += 1
        return done

    return run


@pytest.fixture
def llm(monkeypatch) -> Iterator[FakeLlm]:
    """A real HTTP server in place of the two LLMs. It keeps every request."""
    fake = FakeLlm().start()
    for judge in "ab":
        monkeypatch.setattr(get_core_settings(), f"judge_{judge}_url", fake.url)
    waits: list[float] = []
    monkeypatch.setattr("app.judges.client.pause", waits.append)
    fake.waits = waits
    yield fake
    fake.server.shutdown()
    fake.server.server_close()


CRITERION = {"description": "What to look at", "low": "Little", "medium": "Some", "high": "All"}


def criteria(marks: dict[str, float]) -> dict[str, object]:
    return {"criteria": [{"name": n, "max_marks": m, **CRITERION} for n, m in marks.items()]}


@pytest.fixture
def ready(as_role) -> Callable[..., tuple[Browser, str]]:
    """An open hackathon with an active rubric, and a signed-in Admin."""
    signed_in: list[Browser] = []

    def make(name: str = "Open Day", marks: dict[str, float] | None = None) -> tuple[Browser, str]:
        if not signed_in:
            signed_in.append(as_role(Role.ADMIN)[0])
        admin = signed_in[0]
        body = {"name": name, "problem_statement": f"Problem of {name}", "confirmed": True}
        hackathon = admin.post("/hackathons", body).json()["id"]
        base = f"/hackathons/{hackathon}"
        rubric = admin.post(f"{base}/rubrics", {}).json()["id"]
        body = criteria(marks or {"Working product": 60, "Idea": 40})
        assert admin.put(f"{base}/rubrics/{rubric}", body).status_code == 200
        assert admin.post(f"{base}/rubrics/{rubric}/activate").status_code == 200
        assert admin.post(f"{base}/open").status_code == 200
        return admin, hackathon

    return make


def scripted(word: str, script: str, readme: str = "") -> bytes:
    calls = "\n".join(f"    out.{word}_{n}(data.{word}{n * 7}, {n})" for n in range(40))
    head = f"# {word}\n\nfake-judges: {script}\n{readme}" if script else f"# {word}\n{readme}"
    return make_zip({"README.md": head, "main.py": f"def run(out, data):\n{calls}\n"})


class Event:
    """One hackathon on its way through the pipeline."""

    def __init__(self, admin, hackathon, work) -> None:
        self.admin, self.work, self.base = admin, work, f"/hackathons/{hackathon}"
        self.id = hackathon

    def upload(self, team: str, data: bytes, late: bool = False) -> str:
        reply = self.admin.upload(self.id, team, data, query="?late=true" if late else "")
        assert reply.status_code == 201
        return reply.json()["id"]

    def close(self) -> None:
        self.work()
        assert self.admin.post(f"{self.base}/close").status_code == 200
        self.work()

    def info(self) -> dict:
        return self.admin.get(f"{self.base}/evaluation").json()

    def start(self, **more):
        body = {"projects": self.info()["plan"]["projects"], **more}
        reply = self.admin.post(f"{self.base}/evaluation", body)
        self.work()
        return reply

    def project(self, submission: str) -> dict:
        return self.admin.get(f"{self.base}/submissions/{submission}").json()

    def result(self, submission: str) -> dict:
        return self.admin.get(f"{self.base}/submissions/{submission}/evaluation").json()


@pytest.fixture
def configure(monkeypatch):
    """Change a server setting for the API and the worker."""

    def change(name: str, value: object) -> None:
        for settings in (get_core_settings(), get_settings()):
            monkeypatch.setattr(settings, name, value)

    return change


@pytest.fixture
def event(ready, work, llm):
    return lambda *args: Event(*ready(*args), work)


@pytest.fixture
def evaluated(event):
    """Evaluate one project and return the event and the project's ID."""

    def run(script: str = "", readme: str = "") -> tuple[Event, str]:
        one = event()
        own = one.upload("Team", scripted("ant", script, readme))
        one.close()
        assert one.start().status_code == 200
        return one, own

    return run


WHY = "I ran through the code and compared it with the level guide."
FAR = "A=70,70 B=85,85"  # Both rounds are 15 marks apart, so a person decides.


class Desk:
    """One project that waits for a person, and somebody who reviews it."""

    def __init__(self, event, project: str, client=None) -> None:
        self.event, self.id, self.client = event, project, client or event.admin
        self.path = f"{event.base}/submissions/{project}/reviews"
        found = self.info()
        self.criteria = [(c["id"], c["max_marks"]) for c in found["criteria"]]
        rounds = event.result(project)["rounds"]
        # In the order of the rubric. The marks of a judge come in no fixed order.
        self.judges = {}
        for name, run in (rounds[-1]["judges"] if rounds else {}).items():
            marks = {s["criterion_id"]: s["score"] for s in run["scores"]}
            self.judges[name] = [marks[own] for own, _ in self.criteria if own in marks]

    def info(self) -> dict:
        return self.client.get(self.path).json()

    def body(self, start: str, marks: list, reasons: list[str] | None = None, **more) -> dict:
        reasons = reasons or ["Checked by hand."] * len(marks)
        items = [
            {"criterion_id": own, "mark": mark, "reason": reason}
            for (own, _), mark, reason in zip(self.criteria, marks, reasons, strict=True)
        ]
        info = self.info()
        replaces = next((r["version"] for r in info["reviews"] if not r["superseded_at"]), 0)
        return {
            "started_from": start,
            "rubric_version": info["rubric_version"],
            "replaces": replaces,
            "items": items,
            "justification": WHY,
            **more,
        }

    def send(self, *args, **more):
        return self.client.post(self.path, self.body(*args, **more))


@pytest.fixture
def desk(evaluated):
    def make(script: str = FAR, readme: str = "") -> Desk:
        event, own = evaluated(script, readme)
        assert event.project(own)["status"] == "NEEDS_REVIEW"
        return Desk(event, own)

    return make
