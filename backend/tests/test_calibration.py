"""Calibration against human scores. Point 6 of the owner's list."""

from decimal import Decimal
from fractions import Fraction

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, ProgrammingError

from app.models import Role
from app.services.calibration import measure, spearman
from tests.conftest import Event, criteria, sample, scripted

WORDS = ["ant", "bee", "cat", "dog", "elk", "fox", "gnu", "hen", "ibis", "jay"]
LABEL = "Test mode, not real accuracy"


class Set(Event):
    """One calibration set."""

    def __init__(self, admin, work, name="Past projects") -> None:
        body = {
            "name": name,
            "problem_statement": "Old projects",
            "confirmed": True,
            "is_calibration": True,
        }
        super().__init__(admin, admin.post("/hackathons", body).json()["id"], work)
        rubric = admin.post(f"{self.base}/rubrics", {}).json()["id"]
        admin.put(f"{self.base}/rubrics/{rubric}", criteria({"Product": 60, "Idea": 40}))
        assert admin.post(f"{self.base}/rubrics/{rubric}/activate").status_code == 200
        assert admin.post(f"{self.base}/open").status_code == 200
        self.path = f"{self.base}/calibration"

    def fill(self, scripts: list[str], humans: list[float]) -> None:
        for word, script in zip(WORDS, scripts, strict=False):
            self.upload(word, scripted(word, script))
        self.close()
        self.humans(humans)

    def humans(self, values: list[float]):
        body = [{"submission_id": s["id"], "human_score": v}
                for s, v in zip(self.state()["samples"], values, strict=False)]  # fmt: skip
        return self.admin.put(f"{self.path}/scores", {"scores": body})

    def state(self, query: str = "") -> dict:
        return self.admin.get(f"{self.path}{query}").json()

    def run(self, work: bool = True, **more):
        body = {"projects": self.state()["plan"]["projects"], **more}
        reply = self.admin.post(self.path, body)
        if work:
            self.work()
        return reply


@pytest.fixture
def past(as_role, work, llm):
    admin = as_role(Role.ADMIN)[0]
    return lambda name="Past projects": Set(admin, work, name)


CLOSE = [f"A={60 + n * 3} B={62 + n * 3}" for n in range(10)]
APP = [62 + n * 3 for n in range(10)]


def test_a_complete_run_with_three_repeats(past, llm, db):
    one = past()
    one.fill(CLOSE, [v - 4 for v in APP])
    assert one.state()["blockers"] == []
    assert one.run().status_code == 201
    assert len(llm.requests) == 10 * 3 * 2  # Really asked three times.
    state = one.state()
    run, report = state["run"], state["report"]
    assert (run["state"], run["done"], run["projects"], run["label"]) == ("DONE", 30, 10, LABEL)
    app, a, b = report["app"], report["judge_a"], report["judge_b"]
    assert (app["compared"], app["mean_error"], app["signed_error"]) == (30, 4.0, 4.0)
    assert (app["within_5"], app["spearman"]) == (100.0, 1.0)
    assert (app["error_met"], app["within_met"], app["spearman_met"]) == (True, True, True)
    # Each judge alone. The app takes the higher one, so it is more generous than Judge A.
    assert (a["mean_error"], a["signed_error"], b["signed_error"]) == (2.0, 2.0, 4.0)
    assert report["projects"][0] == {
        "team_name": "ant", "human_score": 58.0, "final": [62.0] * 3, "judge_a": [60.0] * 3,
        "judge_b": [62.0] * 3, "reasons": [],
    }  # fmt: skip
    # The numbers come from saved rows, one for each project and repeat.
    rows = db.execute(text("SELECT human_score, final_score FROM calibration_results")).all()
    assert len(rows) == 30 and sum(abs(r[1] - r[0]) for r in rows) / 30 == 4


def test_missed_targets_are_shown_and_cannot_be_changed(past, db):
    one = past()
    # The app is far too generous, and its order is the opposite of the human one.
    one.fill(CLOSE, [40 - n for n in range(10)])
    one.run()
    report = one.state()["report"]
    app = report["app"]
    expected = sum(v - (40 - n) for n, v in enumerate(APP)) / 10
    assert app["mean_error"] == app["signed_error"] == expected > 5
    assert (app["within_5"], app["spearman"]) == (0.0, -1.0)
    assert (app["error_met"], app["within_met"], app["spearman_met"]) == (False, False, False)
    # Nobody can improve a finished run: not the results, and not by editing human scores.
    for change in (
        "UPDATE calibration_results SET final_score = 40",
        "DELETE FROM calibration_results",
        "UPDATE calibration_results SET human_score = 80",
        "DELETE FROM calibration_runs",
        "UPDATE calibration_runs SET mode = 'live'",
    ):
        with pytest.raises(ProgrammingError, match="permission denied"):
            db.execute(text(change))
        db.rollback()
    assert one.humans([float(v) for v in APP]).status_code == 200
    assert one.state()["report"] == report
    log = one.admin.get("/audit?action=HUMAN_SCORES_CHANGED").json()["items"][0]
    assert (log["before"]["ant"], log["after"]["ant"]) == ("40.0", "62.0")
    # A new run uses the new scores. The old run stays in the list.
    one.run()
    assert one.state()["report"]["app"]["mean_error"] == 0.0
    assert [r["number"] for r in one.state()["runs"]] == [2, 1]
    assert one.state("?run=1")["report"] == report


def test_projects_without_an_automatic_score_are_counted_openly(past):
    one = past()
    one.fill(["A=60,60 B=80,80", "A=82 B=fail", *CLOSE[2:]], APP)
    one.run()
    report = one.state()["report"]
    assert (report["results"], report["without_score"]) == (30, 6)
    assert (report["app"]["compared"], report["judge_a"]["compared"]) == (24, 30)
    assert report["judge_b"]["compared"] == 27
    first, second = report["projects"][:2]
    assert (first["final"], first["reasons"]) == ([None] * 3, ["SCORE_GAP"])
    assert (second["judge_b"], second["reasons"]) == ([None] * 3, ["MODEL_FAILED"])


def test_no_report_before_the_run_is_complete(past, work, monkeypatch):
    one = past()
    one.fill(CLOSE, APP)
    one.run(work=False)
    from app.core.database import session_factory
    from app.worker import stages

    for _ in range(12):
        stages.run_one(session_factory())
    state = one.state()
    assert state["run"]["state"] == "RUNNING" and 0 < state["run"]["done"] < 30
    assert state["report"] is None and state["run"]["label"] == LABEL
    # Nothing can change during the run.
    admin, base = one.admin, one.base
    refused = {
        "scores": one.humans(APP),
        "second run": one.run(work=False),
        "late upload": admin.upload(one.id, "Late", scripted("kiwi", ""), query="?late=true"),
        "normal start": admin.post(f"{base}/evaluation", {"projects": 10}),
        "rubric": admin.post(
            f"{base}/rubrics/{admin.get(f'{base}/rubrics').json()[0]['id']}/archive"
        ),
    }
    assert {k: r.status_code for k, r in refused.items()} == dict.fromkeys(refused, 409)
    assert admin.post(f"{one.path}/stop").status_code == 200
    work()
    state = one.state()
    assert (state["run"]["state"], state["report"]) == ("STOPPED", None)
    # After a stop the set is ready again, and a new run is complete.
    assert one.run().status_code == 201
    assert (one.state()["run"]["number"], one.state()["run"]["state"]) == (2, "DONE")


def test_at_least_ten_projects_with_human_scores(past, llm):
    one = past()
    one.fill(CLOSE[:9], APP[:8])
    assert one.state()["blockers"] == [
        "At least 10 usable projects are needed. There are now 9.",
        "1 project has no human score.",
    ]
    reply = one.run()
    assert (reply.status_code, reply.json()["error"]["code"]) == (409, "NOT_READY")
    assert llm.requests == []


@pytest.mark.parametrize("score", [-1, 100.1, 55.55, "abc", None])
def test_wrong_human_scores_are_refused(past, score):
    one = past()
    one.fill(CLOSE, [])
    own = one.state()["samples"][0]["id"]
    body = {"scores": [{"submission_id": own, "human_score": score}]}
    assert one.admin.put(f"{one.path}/scores", body).status_code == 422


def test_copies_are_held_here_too_and_never_reach_a_judge(past, llm):
    one = past()
    for team, name in {"River": "team-river", "Birch": "team-birch-exact-duplicate"}.items():
        one.upload(team, sample(name))
    one.fill(CLOSE, APP)
    assert len(one.state()["samples"]) == 10
    one.run()
    sent = "".join(str(r) for r in llm.requests)
    assert one.state()["run"]["state"] == "DONE" and "best_shelter" not in sent


def test_the_budget_stops_a_run_and_it_goes_on_later(past, llm, configure):
    for judge in "ab":
        configure(f"judge_{judge}_price_in", Decimal(900))
        configure(f"judge_{judge}_price_out", Decimal(20))
    one = past()
    one.fill(CLOSE, APP)
    budget = round(one.state()["plan"]["cost"] / 4, 2)
    one.run(max_budget_usd=budget)
    state = one.state()
    assert one.info()["paused"] == "BUDGET" and state["spent_usd"] <= budget
    assert state["run"]["state"] == "RUNNING" and state["report"] is None
    one.admin.put(f"{one.base}/evaluation/budget", {"max_budget_usd": 100_000})
    one.work()
    assert one.state()["run"]["done"] == 30 and len(llm.requests) == 60


def test_a_calibration_set_is_never_a_hackathon(event, work, as_role):
    """Not in lists, not on a leaderboard, not published, and only for Admins."""
    real = event("Real")
    one = Set(real.admin, work)
    one.fill(CLOSE, APP)
    one.run()
    admin = one.admin
    names = [h["name"] for h in admin.get("/hackathons").json()["items"]]
    assert names == ["Real"]
    sets = admin.get("/hackathons?calibration=true").json()["items"]
    assert [h["name"] for h in sets] == ["Past projects"]
    for path in ("dashboard", "results", "results/csv"):
        assert admin.get(f"{one.base}/{path}").status_code == 409
    assert admin.get(f"{real.base}/calibration").status_code == 404
    assert "never be published" in " ".join(admin.get(f"{one.base}/publish").json()["blockers"])
    assert admin.post(f"{one.base}/publish", {"projects": 10}).status_code == 409
    for role in (Role.REVIEWER, Role.VIEWER):
        client, own = as_role(role)
        assert admin.put(f"{one.base}/members/{own}").status_code == 409
        assert client.get(one.path).status_code == 404
        assert client.get("/hackathons?calibration=true").json()["total"] == 0


def test_the_database_refuses_a_wrong_result(past, superuser):
    one = past()
    one.fill(CLOSE, APP)
    one.run()
    with (
        pytest.raises(IntegrityError, match="ck_calibration_results_final"),
        superuser.begin() as raw,
    ):
        raw.execute(text("UPDATE calibration_results SET final_score = total_a"))


def test_live_results_have_no_test_label(past, configure):
    """Still the fake server. Only the setting is live."""
    configure("llm_mode", "live")
    one = past()
    one.fill(CLOSE, APP)
    one.run()
    assert (one.state()["run"]["mode"], one.state()["run"]["label"]) == ("live", None)


# --- The formulas ------------------------------------------------------------------------------


def pairs(*values: tuple[float, float]) -> list[tuple[Decimal, Decimal]]:
    return [(Decimal(str(a)), Decimal(str(b))) for a, b in values]


def test_the_error_numbers_with_an_example_by_hand():
    found = measure([pairs((50, 55), (50, 45)), pairs((60, 70)), pairs((80, 79))])
    # Errors +5, -5, +10, -1.
    assert found.mean_error == Decimal("5.25") and found.signed_error == Decimal("2.25")
    assert found.within_5 == 75 and not found.error_met and not found.within_met


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        ([(1, 1), (2, 2), (3, 3)], 1),
        ([(1, 3), (2, 2), (3, 1)], -1),
        # Example from textbooks: IQ and hours of TV, rho = -29/165.
        ([(106, 7), (100, 27), (86, 2), (101, 50), (99, 28), (103, 29), (97, 20), (113, 12),
          (112, 6), (110, 17)], Fraction(-29, 165)),
        # Equal values share the average place: ranks 1, 2.5, 2.5, 4 against 1, 2, 3, 4.
        ([(1, 1), (2, 2), (2, 3), (3, 4)], 0.948683298),
        ([(1, 1), (2, 2)], None),
        ([(5, 1), (5, 2), (5, 3)], None),
    ],
)  # fmt: skip
def test_spearman(values, expected):
    found = spearman(pairs(*values))
    assert found is None if expected is None else float(found) == pytest.approx(float(expected))


def test_the_targets_include_their_limit():
    exact = measure([pairs((50, 55)), pairs((60, 65)), pairs((70, 75))])
    assert (exact.mean_error, exact.error_met, exact.within_5) == (5, True, 100)
    just_over = measure([pairs((50, 55)), pairs((60, 65)), pairs((70, 75.1))])
    assert just_over.error_met is False
