"""Publishing. Point 6 of the owner's list for Phase 4.

Only live results can be published. For these tests alone the mode is set to live while both
judges are still the fake server on this computer. No real LLM is called.
"""

import pytest

from app.models import Role
from tests.conftest import FAR, Desk, criteria, make_zip, project, sample, scripted

WHY = "They showed us the history of their own work."


@pytest.fixture
def live(configure, event):
    def make(*names: str):
        configure("llm_mode", "live")
        return event(*names)

    return make


def state(event) -> dict:
    return event.admin.get(f"{event.base}/publish").json()


def refused(event, *words: str) -> None:
    """Publishing is refused with 409 and says why, and nothing changes."""
    before = event.admin.get(f"{event.base}/submissions").json()
    found = state(event)
    reply = event.admin.post(f"{event.base}/publish", {"projects": max(1, found["projects"])})
    assert (reply.status_code, reply.json()["error"]["code"]) == (409, "NOT_READY")
    message = reply.json()["error"]["message"]
    assert message == " ".join(found["blockers"])
    assert [w for w in words if w not in message] == []
    assert event.admin.get(f"{event.base}/submissions").json() == before
    assert event.admin.get(event.base).json()["status"] != "PUBLISHED"
    assert event.admin.get(event.base).json()["published_at"] is None


def publish(event, projects: int):
    return event.admin.post(f"{event.base}/publish", {"projects": projects})


def test_blocked_until_everything_is_finished(live, llm):
    """One hackathon with every kind of blocker, removed one after the other."""
    one = live()
    refused(one, "Submissions are not closed.", "No project has a final score.")
    one.upload("Good", scripted("ant", "A=82 B=85"))
    review = one.upload("Far", scripted("bee", FAR))
    one.upload("River", sample("team-river"))
    copy = one.upload("Birch", sample("team-birch-exact-duplicate"))
    refused(one, "Submissions are not closed.", "4 projects are not finished.")
    one.close()
    refused(one, "2 projects are not finished.", "2 projects are on hold.")
    assert one.start().status_code == 200
    held = one.admin.get(f"{one.base}/submissions?status=ON_HOLD").json()["items"]
    assert len(held) == 2
    refused(one, "2 projects are on hold.", "1 project needs a review by a person.")
    assert "not finished" not in " ".join(state(one)["blockers"])

    assert Desk(one, review).send("EMPTY", [40, 20]).status_code == 201
    refused(one, "2 projects are on hold.")
    assert state(one)["blockers"] == ["2 projects are on hold."]

    def decide(own: str, decision: str) -> None:
        match = one.admin.get(f"{one.base}/plagiarism").json()["matches"][0]
        side = next(s for s in (match["a"], match["b"]) if s["id"] == own)
        body = {"decision": decision, "reason": WHY, "match_ids": side["open_match_ids"]}
        reply = one.admin.post(f"{one.base}/submissions/{own}/decision", body)
        assert reply.status_code == 200

    decide(copy, "DISQUALIFY")
    assert state(one)["blockers"] == ["1 project is on hold."]
    decide(next(h["id"] for h in held if h["id"] != copy), "CLEAR")
    assert state(one)["blockers"] == ["1 project is not finished."]  # Queued for the judges.
    refused(one, "1 project is not finished.")
    one.work()
    found = state(one)
    if found["blockers"]:  # The sample may need a review too.
        assert found["blockers"] == ["1 project needs a review by a person."]
        own = next(h["id"] for h in held if h["id"] != copy)
        assert Desk(one, own).send("EMPTY", [40, 20]).status_code == 201
        found = state(one)
    assert (found["blockers"], found["projects"], found["disqualified"]) == ([], 3, 1)

    assert publish(one, 2).json()["error"]["code"] == "PLAN_CHANGED"
    reply = publish(one, 3)
    assert reply.status_code == 200 and reply.json()["published_at"]
    rows = one.admin.get(f"{one.base}/submissions").json()["items"]
    assert sorted(r["status"] for r in rows) == ["DISQUALIFIED", *["PUBLISHED"] * 3]
    assert {r["score"] for r in rows if r["status"] == "PUBLISHED"} >= {85.0, 60.0}
    log = one.admin.get("/audit").json()["items"][0]
    assert (log["action"], log["after"]["projects"]) == ("RESULTS_PUBLISHED", 3)


@pytest.mark.parametrize("status", ["UPLOADED", "PACKED", "QUEUED", "EVALUATING", "VERIFYING"])
def test_every_unfinished_status_blocks(live, superuser, status):
    from sqlalchemy import text

    one = live()
    one.upload("Good", scripted("ant", "A=82 B=85"))
    own = one.upload("Other", scripted("bee", "A=82 B=85"))
    one.close()
    one.start()
    assert state(one)["blockers"] == []
    with superuser.begin() as db:
        db.execute(
            text("UPDATE submissions SET status = :s WHERE id = :i"), {"s": status, "i": own}
        )
    refused(one, "1 project is not finished.")


def test_a_failed_job_blocks(live, llm):
    one = live()
    own = one.upload("Good", scripted("ant", "A=82 B=85"))
    one.upload("Other", project("bee"))
    one.close()
    llm.codes.extend([401])  # The key is refused, so this hackathon stops.
    one.start()
    assert one.project(own)["status"] in ("QUEUED", "EVALUATING")
    refused(one, "not finished")


def test_an_open_choice_between_uploads_blocks(live):
    one = live()
    one.upload("Good", scripted("ant", "A=82 B=85"))
    one.close()
    one.start()
    assert state(one)["blockers"] == []
    one.upload("Good", scripted("bee", "A=82 B=85"), late=True)
    refused(one, "1 team has several uploads. Choose which to keep.")
    one.upload("New", scripted("cat", "A=82 B=85"), late=True)
    refused(one, "1 project is not finished.")


def test_test_mode_can_never_be_published(evaluated, configure):
    """Also when the server is set to live later, because the marks stay made-up ones."""
    one, own = evaluated("A=82 B=85")
    assert one.project(own)["status"] == "AUTO_FINALISED"
    assert state(one)["test_mode"] is True
    refused(
        one, "The marks come from test mode, not from real judges. They can never be published."
    )
    configure("llm_mode", "live")
    refused(one, "They can never be published.")


def test_nothing_can_change_after_publishing(live, as_role):
    one = live()
    own = one.upload("Good", scripted("ant", "A=82 B=85"))
    far = one.upload("Far", scripted("bee", FAR))
    one.close()
    one.start()
    desk = Desk(one, far)
    assert desk.send("EMPTY", [40, 20]).status_code == 201
    body = desk.body("EMPTY", [1, 1])
    rubric = one.admin.post(f"{one.base}/rubrics", {}).json()["id"]
    assert publish(one, 2).status_code == 200
    before = one.admin.get(f"{one.base}/submissions").json()
    admin, base = one.admin, one.base
    replies = {
        "review": admin.post(desk.path, body),
        "publish again": publish(one, 2),
        "late upload": admin.upload(one.id, "Late", project("cat"), query="?late=true"),
        "choose a version": admin.post(f"{base}/submissions/{own}/keep"),
        "decide": admin.post(
            f"{base}/submissions/{own}/decision",
            {"decision": "CLEAR", "reason": WHY, "match_ids": [own]},
        ),
        "details": admin.patch(base, {"name": "Other name"}),
        "new rubric": admin.post(f"{base}/rubrics", {}),
        "change rubric": admin.put(f"{base}/rubrics/{rubric}", criteria({"Idea": 100})),
        "activate rubric": admin.post(f"{base}/rubrics/{rubric}/activate"),
        "delete rubric": admin.delete(f"{base}/rubrics/{rubric}"),
        "start": admin.post(f"{base}/evaluation", {"projects": 1}),
        "budget": admin.put(f"{base}/evaluation/budget", {"max_budget_usd": 5}),
        "starter code": admin.request(
            "PUT", f"{base}/starter", content=make_zip({"a.py": "x = 1"}),
            headers={"x-file-name": "a.zip"},
        ),
    }  # fmt: skip
    assert {name: r.status_code for name, r in replies.items()} == dict.fromkeys(replies, 409)
    assert admin.get(f"{base}/submissions").json() == before
    assert desk.info()["blocked"] == "The results are published, so nothing can change."


def test_what_a_viewer_sees_before_and_after_publishing(live, as_role):
    one = live()
    one.upload("Good", scripted("ant", "A=82 B=85"))
    far = one.upload("Far", scripted("bee", FAR))
    one.close()
    one.start()
    Desk(one, far).send("EMPTY", [40, 20])
    viewer, own = as_role(Role.VIEWER)
    one.admin.put(f"{one.base}/members/{own}")

    def seen() -> dict:
        return {i["team_name"]: i for i in viewer.get(f"{one.base}/submissions").json()["items"]}

    assert {t: i["score"] for t, i in seen().items()} == {"Good": None, "Far": None}
    assert viewer.post(f"{one.base}/publish", {"projects": 2}).status_code == 403
    assert publish(one, 2).status_code == 200
    assert {t: i["score"] for t, i in seen().items()} == {"Good": 85.0, "Far": 60.0}
    assert {key for i in seen().values() for key in i} == {
        "id", "team_name", "status", "uploaded_at", "score",
    }  # fmt: skip
    for name in ("report", "report/pdf", "report/txt", "team-report", "reviews", "evaluation"):
        assert viewer.get(f"{one.base}/submissions/{far}/{name}").status_code == 403
    # The team version is no longer a preview, and the full report says that it is published.
    team = one.admin.get(f"{one.base}/submissions/{far}/team-report/txt").text
    assert "not published" not in team and "Test mode" not in team
    full = one.admin.get(f"{one.base}/submissions/{far}/report/txt").text
    assert "Manually finalised, published" in full
