import pytest
from sqlalchemy import text

from app.models import Role
from tests.conftest import CRITERION, criteria


@pytest.fixture
def base(as_role):
    admin, _ = as_role(Role.ADMIN)
    body = {"name": "Open Day", "problem_statement": "Build something useful"}
    return admin, f"/hackathons/{admin.post('/hackathons', body).json()['id']}/rubrics"


def draft(admin, base, marks):
    rubric = admin.post(base, {}).json()["id"]
    saved = admin.put(f"{base}/{rubric}", criteria(marks))
    assert saved.status_code == 200
    return rubric, saved.json()


@pytest.mark.parametrize(
    ("marks", "total"),
    [({"A": 60, "B": 39.5}, "99.5"), ({"A": 60, "B": 40.5}, "100.5"), ({"A": 85}, "85")],
)
def test_total_must_be_exactly_100(base, marks, total):
    admin, path = base
    rubric, saved = draft(admin, path, marks)
    assert saved["problems"] == [f"The marks add up to {total}. They must total 100."]
    refused = admin.post(f"{path}/{rubric}/activate")
    assert refused.status_code == 409 and refused.json()["error"]["code"] == "RUBRIC_INCOMPLETE"
    assert admin.get(path).json()[0]["status"] == "DRAFT"


def test_total_of_100_can_be_activated(base):
    admin, path = base
    rubric, saved = draft(admin, path, {"A": 33.3, "B": 33.3, "C": 33.4})
    assert (saved["total"], saved["problems"]) == (100, [])
    assert admin.post(f"{path}/{rubric}/activate").json()["status"] == "ACTIVE"


def test_empty_missing_or_repeated_parts_block_activation(base):
    admin, path = base
    empty = admin.post(path, {}).json()
    assert empty["problems"] == ["Add at least one criterion."]
    assert admin.post(f"{path}/{empty['id']}/activate").status_code == 409
    body = {
        "criteria": [
            {**CRITERION, "name": "Idea", "max_marks": 50, "high": " "},
            {**CRITERION, "name": "idea", "max_marks": 50},
        ]
    }
    saved = admin.put(f"{path}/{empty['id']}", body).json()
    assert saved["problems"] == [
        "Idea needs a guide for high marks.",
        "Two criteria have the name idea.",
    ]
    assert admin.post(f"{path}/{empty['id']}/activate").status_code == 409


@pytest.mark.parametrize("marks", [0, -5, 100.5, 10.25, "NaN", "Infinity", None])
def test_marks_are_strict(base, marks):
    admin, path = base
    rubric = admin.post(path, {}).json()["id"]
    body = {"criteria": [{**CRITERION, "name": "A", "max_marks": marks}]}
    assert admin.put(f"{path}/{rubric}", body).status_code == 422


def test_new_version_replaces_the_active_one(base):
    admin, path = base
    first, _ = draft(admin, path, {"A": 100})
    admin.post(f"{path}/{first}/activate")
    copy = admin.post(path, {"copy_from": first}).json()
    assert (copy["version"], copy["status"], copy["total"]) == (2, "DRAFT", 100)
    admin.put(f"{path}/{copy['id']}", criteria({"B": 70, "C": 30}))
    admin.post(f"{path}/{copy['id']}/activate")
    versions = admin.get(path).json()
    assert [(r["version"], r["status"]) for r in versions] == [(2, "ACTIVE"), (1, "ARCHIVED")]
    assert [c["name"] for c in versions[1]["criteria"]] == ["A"]  # The copy is independent.
    # An archived version never changes.
    assert admin.put(f"{path}/{first}", criteria({"X": 100})).status_code == 409


def test_active_rubric_must_stay_complete(base):
    admin, path = base
    rubric, _ = draft(admin, path, {"A": 100})
    admin.post(f"{path}/{rubric}/activate")
    assert admin.put(f"{path}/{rubric}", criteria({"A": 90})).status_code == 409
    assert admin.put(f"{path}/{rubric}", criteria({"A": 90, "B": 10})).status_code == 200


def test_a_used_rubric_is_never_changed_or_deleted(base, superuser):
    admin, path = base
    rubric, _ = draft(admin, path, {"A": 100})
    admin.post(f"{path}/{rubric}/activate")
    with superuser.begin() as db:
        db.execute(text("UPDATE rubrics SET used_at = now()"))
    assert admin.put(f"{path}/{rubric}", criteria({"B": 100})).status_code == 409
    assert admin.delete(f"{path}/{rubric}").status_code == 409
    other, _ = draft(admin, path, {"B": 100})
    refused = admin.post(f"{path}/{other}/activate")
    assert refused.json()["error"]["code"] == "EVALUATION_STARTED"


def test_nothing_changes_after_publishing(base, superuser):
    admin, path = base
    rubric, _ = draft(admin, path, {"A": 100})
    with superuser.begin() as db:
        db.execute(text("UPDATE hackathons SET status = 'PUBLISHED'"))
    assert admin.put(f"{path}/{rubric}", criteria({"B": 100})).status_code == 409
    assert admin.post(f"{path}/{rubric}/activate").status_code == 409
    assert admin.delete(f"{path}/{rubric}").status_code == 409
    assert admin.post(path, {}).status_code == 409


def test_only_admins_see_drafts_and_change_rubrics(base, as_role):
    admin, path = base
    active, _ = draft(admin, path, {"A": 100})
    admin.post(f"{path}/{active}/activate")
    secret_draft, _ = draft(admin, path, {"B": 100})
    for role in (Role.VIEWER, Role.REVIEWER):
        other, user_id = as_role(role)
        admin.put(path.replace("rubrics", f"members/{user_id}"))
        assert [r["id"] for r in other.get(path).json()] == [active]
        for refused in (
            other.post(path, {}),
            other.put(f"{path}/{secret_draft}", criteria({"C": 100})),
            other.delete(f"{path}/{secret_draft}"),
            other.post(f"{path}/{secret_draft}/activate"),
            other.post(f"{path}/{active}/archive"),
        ):
            assert refused.status_code == 403
    assert [(r["version"], r["status"]) for r in admin.get(path).json()] == [
        (2, "DRAFT"),
        (1, "ACTIVE"),
    ]


def test_every_change_is_in_the_audit_log(base):
    admin, path = base
    rubric, _ = draft(admin, path, {"A": 100})
    admin.post(f"{path}/{rubric}/activate")
    admin.delete(f"{path}/{rubric}")
    log = admin.get("/audit?page_size=100").json()["items"]
    actions = [r["action"] for r in log if r["action"].startswith("RUBRIC")]
    assert actions == ["RUBRIC_DELETED", "RUBRIC_ACTIVATED", "RUBRIC_CHANGED", "RUBRIC_CREATED"]
    assert admin.get("/audit/verify").json()["intact"] is True
