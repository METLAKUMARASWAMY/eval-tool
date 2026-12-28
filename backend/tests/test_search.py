"""The search in the top bar and the Settings page."""

import json

import pytest
from pydantic import SecretStr
from sqlalchemy import update

from app.core.config import get_settings
from app.models import Hackathon, Job, Role, Submission
from tests.conftest import project


@pytest.fixture
def two(db, as_role, make_hackathon):
    """An Admin with two hackathons that both have a team "Blue Whale". Members only see one."""
    admin, admin_id = as_role(Role.ADMIN)
    people = {role: as_role(role) for role in (Role.REVIEWER, Role.VIEWER)}
    inside = tuple(user_id for _, user_id in people.values())
    mine = make_hackathon("Blue Sky", admin_id, inside)
    other = make_hackathon("Deep Blue", admin_id)
    db.execute(update(Hackathon).values(status="OPEN"))
    db.commit()
    for hackathon in (mine, other):
        assert admin.upload(hackathon.id, "Blue Whale", project("ant")).status_code == 201
    assert admin.upload(mine.id, "Red 100%_Fox", project("bee")).status_code == 201
    return admin, {role: client for role, (client, _) in people.items()}, mine, other


def find(client, words: str):
    reply = client.get("/search", params={"q": words})
    assert reply.status_code == 200
    return reply.json()


def test_an_admin_finds_everything(two):
    admin, _, mine, other = two
    found = find(admin, "blue")
    assert [h["name"] for h in found["hackathons"]] == ["Blue Sky", "Deep Blue"]
    assert {t["hackathon_id"] for t in found["teams"]} == {str(mine.id), str(other.id)}
    assert found["hackathons_total"] == found["teams_total"] == 2


@pytest.mark.parametrize("role", [Role.REVIEWER, Role.VIEWER])
def test_members_find_only_their_own_hackathons(two, role):
    _, clients, mine, other = two
    reply = clients[role].get("/search", params={"q": "blue"})
    found = reply.json()
    # The totals must not tell either that something else exists.
    assert found["hackathons_total"] == found["teams_total"] == 1
    assert [h["id"] for h in found["hackathons"]] == [str(mine.id)]
    assert [t["hackathon_id"] for t in found["teams"]] == [str(mine.id)]
    assert str(other.id) not in reply.text and "Deep" not in reply.text
    assert find(clients[role], "deep") == {
        "hackathons": [], "hackathons_total": 0, "teams": [], "teams_total": 0,
    }  # fmt: skip


def test_access_ends_at_once(two, db):
    admin, clients, mine, _ = two
    viewer = clients[Role.VIEWER]
    assert find(viewer, "whale")["teams_total"] == 1
    user_id = viewer.get("/auth/me").json()["id"]
    assert admin.delete(f"/hackathons/{mine.id}/members/{user_id}").status_code == 204
    assert find(viewer, "whale")["teams_total"] == 0


def test_a_viewer_gets_no_trace_of_a_hold_or_a_copy(two, db):
    admin, clients, _, _ = two
    for real, seen in (("ON_HOLD", "QUEUED"), ("DISQUALIFIED", "NOT_RANKED")):
        db.execute(update(Submission).values(status=real))
        db.commit()
        reply = clients[Role.VIEWER].get("/search", params={"q": "whale"})
        team = reply.json()["teams"][0]
        assert team["status"] == seen and real not in reply.text
        assert set(team) == {"id", "team_name", "hackathon_id", "hackathon_name", "status"}
        assert find(clients[Role.REVIEWER], "whale")["teams"][0]["status"] == real
    # The status is no search word.
    assert find(admin, "disqualified")["teams_total"] == 0


def test_a_failed_step_is_shown_only_to_people_who_can_act(two, db):
    _, clients, _, _ = two
    db.execute(update(Job).values(state="FAILED"))
    db.commit()
    assert find(clients[Role.REVIEWER], "whale")["teams"][0]["status"] == "FAILED"
    assert find(clients[Role.VIEWER], "whale")["teams"][0]["status"] == "UPLOADED"


def test_one_result_for_a_team_with_several_uploads(two):
    admin, _, mine, _ = two
    assert admin.upload(mine.id, "red 100%_fox", project("cat")).status_code == 201
    listed = admin.get(f"/hackathons/{mine.id}/submissions?search=red").json()["items"]
    newest = max(listed, key=lambda item: item["version"])
    found = find(admin, "RED")
    assert found["teams_total"] == 1 and found["teams"][0]["id"] == newest["id"]


@pytest.mark.parametrize(
    ("words", "teams"),
    [("%", 1), ("_", 1), ("100%_f", 1), ("  rEd   100%_FOX ", 1), ("' OR 1=1 --", 0), ("\\", 0)],
)
def test_signs_are_plain_text(two, words, teams):
    admin, *_ = two
    assert find(admin, words)["teams_total"] == teams


def test_only_the_first_eight_with_the_real_total(two):
    admin, _, mine, _ = two
    for number in range(10):
        assert admin.upload(mine.id, f"Team {number}", project(f"w{number}")).status_code == 201
    found = find(admin, "team")
    assert len(found["teams"]) == 8 and found["teams_total"] == 10


@pytest.mark.parametrize("query", ["", "?q=", "?q=" + "x" * 121])
def test_bad_searches_are_refused(two, query):
    assert two[0].get(f"/search{query}").status_code == 422
    assert find(two[0], "   ")["teams_total"] == 0


def test_calibration_sets_are_only_for_admins(two, db):
    admin, clients, mine, _ = two
    db.execute(update(Hackathon).where(Hackathon.id == mine.id).values(is_calibration=True))
    db.commit()
    assert find(admin, "sky")["hackathons"][0]["is_calibration"] is True
    for client in clients.values():
        assert find(client, "sky")["hackathons_total"] == 0
        assert find(client, "whale")["teams_total"] == 0


def test_settings_show_the_real_values_and_no_secret(as_role, configure, monkeypatch):
    configure("judge_a_url", "https://someone:hidden-word@judge.example/v1/hidden-path?k=hidden")
    configure("reevaluation_round", False)
    admin, _ = as_role(Role.ADMIN)
    reply = admin.get("/settings")
    data, s = reply.json(), get_settings()
    assert data["judges"][0]["server"] == "judge.example"
    assert data["judges"][1]["model"] == s.judge_b_model
    assert data["judges"][0]["price_in"] == float(s.judge_a_price_in)
    assert data["scoring"]["second_round"] is False and data["scoring"]["gap_limit"] == 5
    assert data["uploads"]["zip_mb"] == s.max_zip_mb
    secrets = [v.get_secret_value() for _, v in s if isinstance(v, SecretStr)]
    assert len(secrets) >= 2
    for word in (*secrets, "hidden", "someone", "postgresql"):
        assert word not in reply.text
    names = json.dumps(data).lower()
    assert not any(word in names for word in ("api_key", "secret", "database", "jwt", "token_"))


def test_settings_cannot_be_changed_in_the_app(as_role):
    admin, _ = as_role(Role.ADMIN)
    for method in ("POST", "PUT", "PATCH", "DELETE"):
        assert admin.request(method, "/settings", json={"mode": "live"}).status_code == 405
