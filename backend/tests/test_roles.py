"""Every endpoint against every role, including not signed in."""

from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.routing import APIRoute, iter_route_contexts
from sqlalchemy import select

from app.models import (
    Job,
    PackedFile,
    PlagiarismCheck,
    PlagiarismMatch,
    ProblemFile,
    ProblemVersion,
    ProblemVersionFile,
    Role,
    Rubric,
    RubricCriterion,
    Submission,
)
from tests.conftest import CRITERION, NEW_PASSWORD, PASSWORD, criteria, make_zip

USER = {
    "name": "New Person",
    "email": "new@example.com",
    "role": "VIEWER",
    "temporary_password": NEW_PASSWORD,
}

H = "/api/v1/hackathons/{hackathon_id}"
ZIP = make_zip({"main.py": "print('hello')"})
MATCH = UUID(int=7)
DECISION = {
    "decision": "CLEAR",
    "reason": "They showed us their own work.",
    "match_ids": [str(MATCH)],
}

REVIEW = {
    "started_from": "EMPTY",
    "rubric_version": 1,
    "items": [{"criterion_id": str(UUID(int=9)), "mark": 1, "reason": "It works."}],
    "justification": "It works as the problem statement asks.",
}

SCORES = {"scores": [{"submission_id": str(UUID(int=1)), "human_score": 70}]}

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
    ("POST", "/api/v1/hackathons"): (
        {"name": "New", "problem_statement": "Build it", "confirmed": True}, 401, 403, 403, 201,
    ),
    ("PATCH", f"{H}"): ({"name": "Renamed"}, 401, 403, 403, 200),
    ("GET", f"{H}/problem"): (None, 401, 200, 200, 200),
    ("PUT", f"{H}/problem"): ({"text": "New", "confirmed": True}, 401, 403, 403, 200),
    ("GET", f"{H}/problem/files/{{file_id}}"): (None, 401, 200, 200, 200),
    # 404: they get in, but only the row of this file exists. test_problem.py downloads real ones.
    ("GET", f"{H}/problem/files/{{file_id}}/download"): (None, 401, 404, 404, 404),
    ("GET", f"{H}/starter"): (None, 401, 403, 200, 200),
    ("GET", f"{H}/starter/download"): (None, 401, 403, 404, 404),
    ("POST", "/api/v1/problem-files"): (ZIP, 401, 403, 403, 201),
    ("GET", "/api/v1/problem-files"): (None, 401, 403, 403, 200),
    ("DELETE", "/api/v1/problem-files/{file_id}"): (None, 401, 403, 403, 404),
    ("POST", "/api/v1/problem-check"): ({"text": "x"}, 401, 403, 403, 200),
    ("GET", f"{H}/setup"): (None, 401, 403, 403, 200),
    ("POST", f"{H}/open"): (None, 401, 403, 403, 200),
    ("POST", f"{H}/close"): (None, 401, 403, 403, 200),
    ("PUT", f"{H}/starter"): (ZIP, 401, 403, 403, 200),
    ("DELETE", f"{H}/starter"): (None, 401, 403, 403, 200),
    ("GET", f"{H}/members"): (None, 401, 403, 403, 200),
    ("PUT", f"{H}/members/{{user_id}}"): (None, 401, 403, 403, 204),
    ("DELETE", f"{H}/members/{{user_id}}"): (None, 401, 403, 403, 204),
    ("GET", f"{H}/rubrics"): (None, 401, 200, 200, 200),
    ("POST", f"{H}/rubrics"): ({}, 401, 403, 403, 201),
    ("PUT", f"{H}/rubrics/{{rubric_id}}"): (criteria({"Idea": 30}), 401, 403, 403, 200),
    ("DELETE", f"{H}/rubrics/{{rubric_id}}"): (None, 401, 403, 403, 204),
    ("POST", f"{H}/rubrics/{{rubric_id}}/activate"): (None, 401, 403, 403, 200),
    ("POST", f"{H}/rubrics/{{rubric_id}}/archive"): (None, 401, 403, 403, 200),
    ("GET", f"{H}/submissions"): (None, 401, 200, 200, 200),
    ("POST", f"{H}/submissions"): (ZIP, 401, 403, 403, 201),
    ("GET", f"{H}/submissions/{{submission_id}}"): (None, 401, 403, 200, 200),
    ("GET", f"{H}/submissions/{{submission_id}}/packed"): (None, 401, 403, 200, 200),
    ("POST", f"{H}/submissions/{{submission_id}}/keep"): (None, 401, 403, 403, 200),
    ("POST", f"{H}/submissions/{{submission_id}}/decision"): (DECISION, 401, 403, 403, 200),
    ("GET", f"{H}/plagiarism"): (None, 401, 403, 403, 200),
    ("GET", f"{H}/plagiarism/{{match_id}}/code"): (None, 401, 403, 403, 200),
    ("GET", f"{H}/evaluation"): (None, 401, 403, 403, 200),
    # 409: the Admin gets in, but this small hackathon is not ready. test_judging.py starts it.
    ("POST", f"{H}/evaluation"): ({"projects": 1}, 401, 403, 403, 409),
    ("POST", f"{H}/evaluation/continue"): (None, 401, 403, 403, 409),
    ("POST", f"{H}/evaluation/cancel"): (None, 401, 403, 403, 409),
    ("PUT", f"{H}/evaluation/budget"): ({"max_budget_usd": 5}, 401, 403, 403, 409),
    ("GET", f"{H}/submissions/{{submission_id}}/evaluation"): (None, 401, 403, 200, 200),
    ("GET", f"{H}/reviews"): (None, 401, 403, 200, 200),
    ("GET", f"{H}/submissions/{{submission_id}}/reviews"): (None, 401, 403, 200, 200),
    # 409 and 404: they get in, but this project is on hold and has no score. test_reviews.py and
    # test_reports.py do the same with a finished project.
    ("POST", f"{H}/submissions/{{submission_id}}/reviews"): (REVIEW, 401, 403, 409, 409),
    ("GET", f"{H}/submissions/{{submission_id}}/report"): (None, 401, 403, 404, 404),
    ("GET", f"{H}/submissions/{{submission_id}}/report/{{kind}}"): (None, 401, 403, 404, 404),
    ("GET", f"{H}/submissions/{{submission_id}}/team-report"): (None, 401, 403, 403, 404),
    ("GET", f"{H}/submissions/{{submission_id}}/team-report/{{kind}}"): (
        None, 401, 403, 403, 404,
    ),
    ("GET", f"{H}/dashboard"): (None, 401, 200, 200, 200),
    ("GET", f"{H}/results"): (None, 401, 200, 200, 200),
    ("GET", f"{H}/results/csv"): (None, 401, 200, 200, 200),
    # 404: the Admin gets in, but this is not a calibration set. test_calibration.py uses one.
    ("GET", f"{H}/calibration"): (None, 401, 403, 403, 404),
    ("PUT", f"{H}/calibration/scores"): (SCORES, 401, 403, 403, 404),
    ("POST", f"{H}/calibration"): ({"projects": 10}, 401, 403, 403, 404),
    ("POST", f"{H}/calibration/stop"): (None, 401, 403, 403, 404),
    ("GET", "/api/v1/usage"): (None, 401, 403, 403, 200),
    ("GET", f"{H}/publish"): (None, 401, 403, 403, 200),
    ("POST", f"{H}/publish"): ({"projects": 1}, 401, 403, 403, 409),
    ("GET", f"{H}/queue"): (None, 401, 403, 403, 200),
    ("POST", "/api/v1/queue/pause"): (None, 401, 403, 403, 204),
    ("POST", "/api/v1/queue/resume"): (None, 401, 403, 403, 204),
    ("POST", "/api/v1/queue/jobs/{job_id}/retry"): (None, 401, 403, 403, 204),
    ("GET", "/api/v1/search"): (None, 401, 200, 200, 200),
    ("GET", "/api/v1/settings"): (None, 401, 403, 403, 200),
    ("GET", "/api/v1/audit"): (None, 401, 403, 403, 200),
    ("GET", "/api/v1/audit/verify"): (None, 401, 403, 403, 200),
}  # fmt: skip
# What the hackathon and rubric must look like for an Admin to succeed.
STATUS = {f"{H}/open": "DRAFT", f"{H}/rubrics/{{rubric_id}}/archive": "OPEN"}
ACTIVE = {f"{H}/rubrics/{{rubric_id}}/archive"}
ROLES = [None, Role.VIEWER, Role.REVIEWER, Role.ADMIN]


def test_every_endpoint_is_in_the_matrix(app: FastAPI):
    found = {
        (method, route.path)
        for route in iter_route_contexts(app.routes)
        if isinstance(route.route, APIRoute)
        for method in route.methods
    }
    assert found == set(MATRIX)


@pytest.fixture
def world(db, make_user, make_hackathon):
    """One hackathon that has everything the endpoints need."""

    def make(path: str, members: bool) -> dict[str, object]:
        users = {r: make_user(r) for r in Role}
        target = make_user(Role.VIEWER, "target@example.com")
        inside = (users[Role.VIEWER].id, users[Role.REVIEWER].id) if members else ()
        # The target is a member too, except where the endpoint has to add them.
        hackathon = make_hackathon("Open Day", users[Role.ADMIN].id, (*inside, target.id))
        hackathon.status = STATUS.get(path, "OPEN")
        hackathon.starter_file_name = hackathon.starter_stored_name = "starter.zip"
        rubric = Rubric(
            hackathon_id=hackathon.id,
            version=1,
            status="ACTIVE" if path in ACTIVE else "DRAFT",
            created_by=users[Role.ADMIN].id,
            criteria=[RubricCriterion(position=0, name="Idea", max_marks=100, **CRITERION)],
        )
        teams = [
            Submission(
                id=UUID(int=number),
                hackathon_id=hackathon.id,
                team_name=f"Team {number}",
                team_key=f"team {number}",
                version=1,
                is_kept=True,
                status="ON_HOLD",
                flags=[],
                file_name=f"private-{number}.zip",
                size_bytes=1,
                zip_sha256="0" * 64,
                stored_name=f"{number}.zip",
                uploaded_by=users[Role.ADMIN].id,
            )
            for number in (1, 2)
        ]
        check = PlagiarismCheck(
            hackathon_id=hackathon.id, threshold=50, projects=2, pairs=1, new_matches=1
        )
        db.add_all([rubric, *teams])
        file = ProblemFile(
            uploaded_by=users[Role.ADMIN].id, name="a.txt", kind="TXT", size_bytes=1,
            sha256="0" * 64, stored_name="problem.bin", state="READY", text="x", notes=[],
        )  # fmt: skip
        db.add(file)
        db.flush()
        version = db.scalars(
            select(ProblemVersion.id).where(ProblemVersion.hackathon_id == hackathon.id)
        ).one()
        db.add(ProblemVersionFile(version_id=version, file_id=file.id, position=0))
        if not path.endswith("/starter"):  # Starter code is fixed after the first check.
            db.add(check)
        db.flush()
        job = Job(hackathon_id=hackathon.id, submission_id=teams[0].id, kind="PACK", state="FAILED")
        db.add_all(
            [
                PackedFile(
                    submission_id=teams[0].id,
                    text="packed",
                    text_sha256="0" * 64,
                    content_sha256="0" * 64,
                    tokens_a=1,
                    tokens_b=1,
                    details={},
                    fingerprints=[],
                    sources=b"",
                ),
                job,
            ]
        )
        if check.id:
            db.add(
                PlagiarismMatch(
                    id=MATCH,
                    hackathon_id=hackathon.id,
                    check_id=check.id,
                    submission_a=teams[0].id,
                    submission_b=teams[1].id,
                    reason="DUPLICATE",
                    similarity=100,
                    regions=[],
                )
            )
        db.commit()
        return {
            "user_id": target.id,
            "hackathon_id": hackathon.id,
            "rubric_id": rubric.id,
            "submission_id": teams[0].id,
            "match_id": MATCH,
            "job_id": job.id,
            "kind": "pdf",
            "file_id": file.id,
        }

    return make


def call(client, endpoint, ids):
    method, path = endpoint
    body = MATRIX[endpoint][0]
    kwargs = {"json": body} if body is not None else {}
    if isinstance(body, bytes):
        headers = {"x-team-name": "Team%20New", "x-file-name": "new.zip"}
        kwargs = {"content": body, "headers": headers}
    if endpoint == ("GET", "/api/v1/problem-files"):
        kwargs = {"params": {"id": str(ids["file_id"])}}
    if endpoint == ("GET", "/api/v1/search"):
        kwargs = {"params": {"q": "team"}}
    return client.request(method, path.removeprefix("/api/v1").format(**ids), **kwargs)


@pytest.mark.parametrize("role", ROLES, ids=lambda r: r or "not signed in")
@pytest.mark.parametrize("endpoint", MATRIX, ids=" ".join)
def test_endpoint_for_role(browser, world, endpoint, role):
    ids = world(endpoint[1], members=True)
    client = browser()
    if role:
        assert client.login(f"{role.lower()}@example.com").status_code == 200
    expected = MATRIX[endpoint][1:][ROLES.index(role)]
    assert call(client, endpoint, ids).status_code == expected


@pytest.mark.parametrize("role", [Role.VIEWER, Role.REVIEWER])
@pytest.mark.parametrize("endpoint", [e for e in MATRIX if e[1].startswith(H)], ids=" ".join)
def test_every_hackathon_endpoint_hides_other_hackathons(browser, world, endpoint, role):
    ids = world(endpoint[1], members=False)
    client = browser()
    client.login(f"{role.lower()}@example.com")
    assert call(client, endpoint, ids).status_code == 404


def test_viewer_gets_no_trace_of_a_hold(browser, world):
    ids = world("", members=True)
    path = f"/hackathons/{ids['hackathon_id']}/submissions"
    viewer, reviewer = browser(), browser()
    viewer.login("viewer@example.com")
    reviewer.login("reviewer@example.com")
    seen = viewer.get(path)
    assert set(seen.json()["items"][0]) == {
        "id", "team_name", "status", "uploaded_at", "score",
    }  # fmt: skip
    assert {i["score"] for i in seen.json()["items"]} == {None}
    assert {i["status"] for i in seen.json()["items"]} == {"QUEUED"}
    assert not any(w in seen.text for w in ("HOLD", "private-", "flags", "problem", "kept"))
    assert viewer.get(f"{path}?status=ON_HOLD").json()["total"] == 0
    assert viewer.get(f"{path}?status=QUEUED").json()["total"] == 2
    # A Reviewer sees the status, but not the matches, the other team or decisions.
    assert reviewer.get(f"{path}?status=ON_HOLD").json()["total"] == 2
    detail = reviewer.get(f"{path}/{ids['submission_id']}")
    assert detail.json()["decisions"] == [] and "Team 2" not in detail.text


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
