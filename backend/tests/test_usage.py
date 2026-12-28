"""Cost estimate, warnings and the budget limit. Point 5 of the owner's list."""

from decimal import Decimal

import pytest
from sqlalchemy import text

from app.models import Role
from app.services.usage import near
from tests.conftest import project, scripted


@pytest.fixture
def expensive(configure):
    """The fake judges answer briefly, so a normal price would be far below one cent."""
    for judge in "ab":
        configure(f"judge_{judge}_price_in", Decimal(900))
        configure(f"judge_{judge}_price_out", Decimal(20))


def requests(db) -> tuple[int, Decimal]:
    row = db.execute(text("SELECT count(*), coalesce(sum(cost_usd), 0) FROM llm_usage")).one()
    db.rollback()
    return row[0], row[1]


def test_the_estimate_is_there_before_anything_is_sent(event, llm, db):
    one = event()
    for word in ("ant", "bee", "cat"):
        one.upload(word, scripted(word, "A=82 B=85"))
    one.close()
    plan = one.info()["plan"]
    assert plan["projects"] == 3 and plan["tokens"] > 0 and plan["cost"] > 0
    assert plan["cost_two_rounds"] == pytest.approx(plan["cost"] * 2)
    assert llm.requests == [] and requests(db)[0] == 0
    # Without the number that was shown, nothing starts.
    for body in ({}, {"projects": 2}, {"projects": 4}):
        assert one.admin.post(f"{one.base}/evaluation", body).status_code in (409, 422)
    one.work()
    assert llm.requests == []
    assert one.start().status_code == 200
    assert len(llm.requests) == 6
    assert requests(db)[1] <= Decimal(str(plan["cost"]))  # The estimate was not too low.


def test_the_warning_starts_at_exactly_80_percent():
    assert not near(Decimal("7.999999"), Decimal(10))
    assert near(Decimal(8), Decimal(10)) and near(Decimal(11), Decimal(10))
    assert near(80, 100) and not near(79, 100)
    assert not near(5, None) and not near(5, 0)


def test_the_warning_is_shown_everywhere(event, superuser):
    one = event()
    one.upload("ant", scripted("ant", "A=82 B=85"))
    one.close()
    one.start(max_budget_usd=5)

    def shown() -> list[bool]:
        dashboard = one.admin.get(f"{one.base}/dashboard").json()["usage"]
        usage = one.admin.get("/usage").json()["hackathons"][0]
        return [one.info()["budget_warning"], dashboard["warning"], usage["warning"]]

    assert shown() == [False] * 3
    for cost, expected in ((3.99, False), (4.00, True)):
        with superuser.begin() as raw:
            raw.execute(text("UPDATE llm_usage SET cost_usd = :c / 2.0"), {"c": cost})
        assert shown() == [expected] * 3


def test_the_queue_stops_at_the_budget_and_never_goes_over_it(event, llm, db, expensive):
    one, other = event("With a budget"), event("Another one")
    for word in ("ant", "bee", "cat", "dog", "elk", "fox"):
        one.upload(word, scripted(word, "A=82 B=85"))
    other.upload("gnu", scripted("gnu", "A=82 B=85"))
    one.close()
    other.close()
    budget = round(one.info()["plan"]["cost"] / 6 * 3, 2)
    assert one.start(max_budget_usd=budget).status_code == 200
    info = one.info()
    assert info["paused"] == "BUDGET" and 0 < info["spent_usd"] <= budget
    done = [p for p in one.admin.get(f"{one.base}/results").json()["items"] if p["score"]]
    assert 0 < len(done) < 6
    # Stopped means stopped: no request more, however often the worker looks.
    before = len(llm.requests)
    for _ in range(3):
        one.work()
    assert len(llm.requests) == before and requests(db)[0] == before
    log = one.admin.get("/audit?action=EVALUATION_PAUSED").json()["items"][0]
    assert log["after"]["reason"] == "BUDGET"
    # Another hackathon goes on.
    assert other.start().status_code == 200
    assert len(llm.requests) == before + 2 and other.info()["paused"] is None
    # With more budget it goes on where it stopped, and marks nobody twice.
    assert (
        one.admin.put(f"{one.base}/evaluation/budget", {"max_budget_usd": 50_000}).status_code
        == 200
    )
    one.work()
    assert one.info()["paused"] is None and len(llm.requests) == 6 * 2 + 2


def test_the_usage_page_adds_up(event, llm, db):
    first, second = event("First"), event("Second")
    llm.codes.extend([500])  # One failed request. It counts as well.
    for one, words in ((first, ("ant", "bee")), (second, ("cat",))):
        for word in words:
            one.upload(word, scripted(word, "A=82 B=85"))
        one.close()
        one.start()
    shown = first.admin.get("/usage").json()
    count, cost = requests(db)
    assert shown["calls"] == count == 7
    for part in ("judges", "hackathons", "days"):
        assert sum(r["calls"] for r in shown[part]) == count
        assert sum(r["cost"] for r in shown[part]) == pytest.approx(float(cost), abs=1e-5)
        tokens = sum(r["input_tokens"] + r["output_tokens"] for r in shown[part])
        assert tokens == shown["tokens"]
    assert sum(r["failed"] for r in shown["judges"]) == 1
    assert shown["mode"] == "fake" and {j["mode"] for j in shown["judges"]} == {"fake"}


def test_provider_limits_warn_at_80_percent(event, configure):
    one = event()
    one.upload("ant", project("ant"))
    one.close()
    one.start()
    used = {j["judge"]: j["input_tokens"] + j["output_tokens"]
            for j in one.admin.get("/usage").json()["judges"]}  # fmt: skip
    configure("judge_a_tokens_per_day", used["A"] * 10 // 8)
    configure("judge_b_tokens_per_day", used["B"] * 10 // 8 + 10)
    limits = {f["judge"]: f["warning"] for f in one.admin.get("/usage").json()["limits"]}
    assert limits == {"A": True, "B": False}


def test_only_admins_see_usage(as_role):
    for role in (Role.REVIEWER, Role.VIEWER):
        assert as_role(role)[0].get("/usage").status_code == 403
