"""Dashboard, results, leaderboard and CSV. Points 1, 2, 3, 4 and 8 of the owner's list.

The expected numbers are calculated here from the tables, not with the code under test.
"""

import csv
import io
import json
import time
from collections import Counter
from decimal import Decimal

import pytest
from many import PLAN, SPECIAL, seed
from sqlalchemy import event as sql_event
from sqlalchemy import text

from app.api.results import safe_cell
from app.core.database import get_engine
from app.models import Role
from tests.conftest import FAR, Desk, criteria, project, sample, scripted

WHY = "They showed us the history of their own work."


@pytest.fixture
def many(db, as_role):
    """200 made-up teams, an Admin, a Reviewer and a Viewer who are assigned to them."""

    class Many:
        def __init__(self) -> None:
            self.admin, own = as_role(Role.ADMIN)
            self.id = str(seed(db, own))
            self.base = f"/hackathons/{self.id}"
            self.reviewer, reviewer = as_role(Role.REVIEWER)
            self.viewer, viewer = as_role(Role.VIEWER)
            for person in (reviewer, viewer):
                assert self.admin.put(f"{self.base}/members/{person}").status_code == 204

        def results(self, query: str = "", client=None) -> dict:
            reply = (client or self.admin).get(f"{self.base}/results?{query}")
            assert reply.status_code == 200, reply.text
            return reply.json()

        def all(self, query: str = "", client=None) -> list[dict]:
            """Every page together, as a person who clicks through them would see it."""
            rows, page = [], 1
            while True:
                found = self.results(f"{query}&page={page}&page_size=100", client)
                rows += found["items"]
                if page * 100 >= found["total"]:
                    assert len(rows) == found["total"]
                    return rows
                page += 1

        def dashboard(self, client=None) -> dict:
            return (client or self.admin).get(f"{self.base}/dashboard").json()

        def csv(self, query: str = "", client=None) -> list[dict[str, str]]:
            reply = (client or self.admin).get(f"{self.base}/results/csv?{query}")
            assert reply.status_code == 200
            assert reply.headers["content-type"] == "text/csv; charset=utf-8"
            return list(csv.DictReader(io.StringIO(reply.content.decode("utf-8-sig"))))

    return Many()


def saved(db, hackathon: str) -> list:
    """What the tables say, read with separate SQL."""
    return db.execute(
        text("""
        SELECT s.team_name, s.status,
          EXISTS (SELECT 1 FROM jobs j WHERE j.submission_id = s.id AND j.state = 'FAILED') failed,
          v.total_a, v.total_b, v.gap, coalesce(m.final_score, v.final_score) AS final
        FROM submissions s
        LEFT JOIN LATERAL (SELECT * FROM verifications WHERE submission_id = s.id
          AND superseded_at IS NULL ORDER BY round DESC LIMIT 1) v ON true
        LEFT JOIN manual_reviews m ON m.submission_id = s.id AND m.superseded_at IS NULL
        WHERE s.hackathon_id = :id"""),
        {"id": hackathon},
    ).all()


# --- Point 1: the numbers are real and match the lists -----------------------------------------


def test_every_number_on_the_dashboard_is_in_the_database_and_opens_the_same_list(many, db):
    rows, shown = saved(db, many.id), many.dashboard()
    real = Counter("FAILED" if r.failed else r.status for r in rows)
    assert real == Counter(PLAN) and shown["total"] == len(rows) == 200
    assert {s["status"]: s["count"] for s in shown["statuses"]} == dict(real)
    for status, count in real.items():
        opened = many.all(f"status={status}")
        assert len(opened) == count and {r["status"] for r in opened} == {status}
    assert sum(s["count"] for s in shown["statuses"]) == shown["total"] == len(many.all())


def test_every_chart_is_in_the_database_and_opens_the_same_list(many, db):
    rows, shown = saved(db, many.id), many.dashboard()
    finals = sorted(float(r.final) for r in rows if r.final is not None)
    assert sorted(shown["scores"]) == finals and len(finals) == 148
    assert sorted(r["score"] for r in many.all("has=score")) == finals
    points = sorted(
        (r.team_name, float(r.total_a), float(r.total_b), float(r.gap))
        for r in rows
        if r.gap is not None
    )
    keys = ("team_name", "judge_a", "judge_b", "gap")
    assert sorted(tuple(p[k] for k in keys) for p in shown["points"]) == points
    assert sorted(tuple(r[k] for k in keys) for r in many.all("has=judges")) == points
    assert len(points) == 162
    # Each bar of both charts opens exactly its projects.
    for low in range(0, 100, 5):
        high = 100 if low == 95 else low + 4.9
        opened = many.all(f"score_min={low}&score_max={high}")
        assert len(opened) == sum(low <= f <= high for f in finals)
    for top in range(1, 11):
        low = 0 if top == 1 else top - 0.9
        opened = many.all(f"has=judges&gap_min={low:.1f}&gap_max={top}")
        assert len(opened) == sum(low - 0.001 <= p[3] <= top for p in points)


def test_the_criterion_averages_are_calculated_from_the_saved_marks(many, db):
    rows = db.execute(
        text("""
        SELECT c.name, c.max_marks, r.judge, s.score FROM criterion_scores s
        JOIN rubric_criteria c ON c.id = s.criterion_id JOIN model_runs r ON r.id = s.run_id
        JOIN verifications v ON r.id IN (v.run_a, v.run_b)
        WHERE v.superseded_at IS NULL AND v.outcome <> 'ROUND_2' ORDER BY c.position""")
    ).all()
    shown = many.dashboard()["criteria"]
    assert [c["name"] for c in shown] == list(dict.fromkeys(r.name for r in rows))
    for item in shown:
        for judge in "AB":
            marks = [r.score for r in rows if (r.name, r.judge) == (item["name"], judge)]
            assert len(marks) == 162
            assert abs(Decimal(str(item[judge.lower()])) - sum(marks) / len(marks)) <= Decimal(
                "0.05"
            )


def test_usage_on_the_dashboard_is_the_sum_of_the_saved_requests(many, db):
    shown = many.dashboard()["usage"]
    rows = db.execute(
        text("SELECT judge, count(*), sum(input_tokens), sum(cost_usd) FROM llm_usage GROUP BY 1")
    ).all()
    found = {j["judge"]: (j["calls"], j["input_tokens"], j["cost"]) for j in shown["judges"]}
    assert found == {r[0]: (r[1], r[2], pytest.approx(float(r[3]))) for r in rows}
    assert shown["spent_usd"] == pytest.approx(sum(j["cost"] for j in shown["judges"]))
    assert (shown["max_budget_usd"], shown["warning"], shown["paused"]) == (3.4, True, "BUDGET")
    assert many.dashboard(many.reviewer)["usage"] is None


def test_an_empty_hackathon_shows_zeros_and_no_sample_numbers(ready):
    admin, own = ready()
    shown = admin.get(f"/hackathons/{own}/dashboard").json()
    assert shown == {
        "total": 0, "statuses": [], "provisional": True, "published_at": None,
        "rubric_version": 1, "scores": [], "test_mode": False, "points": [], "criteria": [],
        "queue": {"waiting": 0, "paused": False, "current": None, "next": [], "finishes_at": None},
        "next_review": None,
        "usage": {"spent_usd": 0, "max_budget_usd": None, "warning": False, "paused": None,
                  "judges": []},
    }  # fmt: skip


def test_the_dashboard_follows_a_real_evaluation(event, db):
    """The whole way through the pipeline, without the seed tool."""
    one = event()
    ids = {
        "Close": one.upload("Close", scripted("ant", "A=82 B=85")),
        "Far": one.upload("Far", scripted("bee", FAR)),
        "Again": one.upload("Again", scripted("cat", "A=78,80 B=85,83")),
        "River": one.upload("River", sample("team-river")),
        "Birch": one.upload("Birch", sample("team-birch-exact-duplicate")),
    }
    base = one.base

    def counts() -> dict[str, int]:
        shown = one.admin.get(f"{base}/dashboard").json()
        return {s["status"]: s["count"] for s in shown["statuses"]}

    assert counts() == {"UPLOADED": 5}
    one.close()
    assert counts() == {"QUEUED": 3, "ON_HOLD": 2}
    one.start()
    assert counts() == {"AUTO_FINALISED": 2, "NEEDS_REVIEW": 1, "ON_HOLD": 2}
    shown = one.admin.get(f"{base}/dashboard").json()
    assert (sorted(shown["scores"]), shown["test_mode"]) == ([83.0, 85.0], True)
    assert shown["next_review"] == ids["Far"]
    # Round 2 replaces round 1 in the charts, as it does in the scoring rules.
    assert {p["team_name"]: (p["judge_a"], p["judge_b"]) for p in shown["points"]} == {
        "Close": (82, 85), "Again": (80, 83), "Far": (70, 85),
    }  # fmt: skip
    assert Desk(one, ids["Far"]).send("EMPTY", [40, 20]).status_code == 201
    shown = one.admin.get(f"{base}/dashboard").json()
    assert sorted(shown["scores"]) == [60.0, 83.0, 85.0] and shown["next_review"] is None


def test_two_uploads_of_one_team_count_once(ready, work):
    admin, own = ready()
    admin.upload(own, "Ant", project("ant"))
    admin.upload(own, "ANT ", project("bee"))
    work()
    assert admin.get(f"/hackathons/{own}/dashboard").json()["total"] == 1
    assert admin.get(f"/hackathons/{own}/results").json()["total"] == 1


# --- Point 2: the leaderboard ------------------------------------------------------------------


def test_equal_scores_share_a_rank_and_the_next_one_is_skipped(event):
    one = event()
    for team, script in {"D": "A=70 B=71", "B": "A=84 B=85", "A": "A=85 B=82", "C": "A=80 B=80",
                         "E": "A=60 B=61"}.items():  # fmt: skip
        one.upload(team, scripted(f"word{team.lower()}", script))
    one.close()
    one.start()
    rows = one.admin.get(f"{one.base}/results?has=score&sort=rank").json()["items"]
    assert [(r["rank"], r["team_name"], r["score"]) for r in rows] == [
        (1, "A", 85.0), (1, "B", 85.0), (3, "C", 80.0), (4, "D", 71.0), (5, "E", 61.0),
    ]  # fmt: skip
    # The rank is the place in the whole hackathon, also in a search.
    found = one.admin.get(f"{one.base}/results?search=d").json()["items"]
    assert [(r["team_name"], r["rank"]) for r in found] == [("D", 4)]


def test_the_leaderboard_with_200_teams(many, db):
    finals = [float(r.final) for r in saved(db, many.id) if r.final is not None]
    rows = many.all("has=score&sort=rank")
    assert [r["score"] for r in rows] == sorted(finals, reverse=True)
    assert all(r["rank"] == 1 + sum(f > r["score"] for f in finals) for r in rows)
    assert max(Counter(r["rank"] for r in rows).values()) > 1  # There are equal scores.
    assert {r["status"] for r in rows} == {"AUTO_FINALISED", "MANUALLY_FINALISED"}


def test_held_and_disqualified_teams_are_not_on_the_leaderboard(event):
    """Also when a team already had a score, and a late copy arrives."""
    one = event()
    one.upload("Good", scripted("ant", "A=70 B=70"))
    river = one.upload("River", sample("team-river"))
    one.close()
    one.start()

    def board() -> dict[str, int]:
        rows = one.admin.get(f"{one.base}/results?has=score&sort=rank").json()["items"]
        return {r["team_name"]: r["rank"] for r in rows}

    if one.project(river)["status"] == "NEEDS_REVIEW":
        assert Desk(one, river).send("EMPTY", [60, 40]).status_code == 201
    assert set(board()) == {"Good", "River"}
    late = one.upload("Birch", sample("team-birch-exact-duplicate"), late=True)
    one.work()
    assert one.project(river)["status"] == "ON_HOLD" and board() == {"Good": 1}
    for own, decision in ((late, "DISQUALIFY"), (river, "CLEAR")):
        match = one.admin.get(f"{one.base}/plagiarism").json()["matches"][0]
        side = next(s for s in (match["a"], match["b"]) if s["id"] == own)
        body = {"decision": decision, "reason": WHY, "match_ids": side["open_match_ids"]}
        assert one.admin.post(f"{one.base}/submissions/{own}/decision", body).status_code == 200
    one.work()
    assert "Birch" not in board()
    names = {r["team_name"]: r for r in one.admin.get(f"{one.base}/results").json()["items"]}
    assert (names["Birch"]["status"], names["Birch"]["score"], names["Birch"]["rank"]) == (
        "DISQUALIFIED", None, None,
    )  # fmt: skip


def test_the_leaderboard_has_one_hackathon_and_one_rubric_version(event, superuser):
    first, second = event("First"), event("Second")
    for one, team in ((first, "Ant"), (second, "Bee")):
        one.upload(team, scripted(team.lower(), "A=82 B=85"))
        one.upload("Both", scripted("both" + team.lower(), "A=70 B=70"))
        one.close()
        one.start()

    def board(one) -> tuple[int, dict]:
        found = one.admin.get(f"{one.base}/results?has=score&sort=rank").json()
        return found["rubric_version"], {r["team_name"]: r["rank"] for r in found["items"]}

    assert board(first) == (1, {"Ant": 1, "Both": 2})
    assert board(second) == (1, {"Bee": 1, "Both": 2})

    # A new version in the first hackathon: nothing of version 1 stays on its leaderboard.
    rubric = first.admin.post(f"{first.base}/rubrics", {}).json()["id"]
    first.admin.put(f"{first.base}/rubrics/{rubric}", criteria({"Idea": 100}))
    body = {"projects": 2, "reason": "The mentor asked for a different balance."}
    path = f"{first.base}/rubrics/{rubric}/activate"
    assert first.admin.post(path, body).status_code == 200
    assert board(first) == (2, {})
    first.work()
    assert board(first) == (2, {"Ant": 1, "Both": 2}) and board(second)[0] == 1

    # Even if an old score were still marked as current, it would not be mixed in.
    with superuser.begin() as raw:
        raw.execute(text("SET LOCAL session_replication_role = replica"))
        raw.execute(
            text("""UPDATE verifications v SET rubric_id = (SELECT id FROM rubrics r
              WHERE r.hackathon_id = :h AND r.version = 1) FROM submissions s
              WHERE s.id = v.submission_id AND s.team_name = 'Ant' AND v.superseded_at IS NULL"""),
            {"h": first.id},
        )
    assert board(first) == (2, {"Both": 1})


def test_scores_are_provisional_until_they_are_published(event, configure, as_role):
    configure("llm_mode", "live")  # Still the fake server. Only live results can be published.
    one = event()
    one.upload("Good", scripted("ant", "A=82 B=85"))
    one.close()
    one.start()
    viewer, own = as_role(Role.VIEWER)
    one.admin.put(f"{one.base}/members/{own}")

    def state(client) -> tuple:
        found = client.get(f"{one.base}/results").json()
        file = client.get(f"{one.base}/results/csv").content.decode("utf-8-sig")
        cell = next(csv.DictReader(io.StringIO(file)))["Score is"]
        shown = client.get(f"{one.base}/dashboard").json()
        row = found["items"][0]
        return found["provisional"], shown["provisional"], cell, row["score"], shown["scores"]

    assert state(one.admin) == (True, True, "Provisional", 85.0, [85.0])
    assert state(viewer) == (True, True, "", None, [])
    assert one.admin.post(f"{one.base}/publish", {"projects": 1}).status_code == 200
    assert state(one.admin) == state(viewer) == (False, False, "Final", 85.0, [85.0])


# --- Point 3: what a Viewer gets ---------------------------------------------------------------

PUBLIC = {"id", "team_name", "status", "uploaded_at", "score", "rank"}
HIDDEN = [
    "judge", "gap", "reason", "hold", "similar", "plagiarism", "copy", "copies", "PRIVATE",
    "disqualified", "fake", "test", "gpt", "qwen", "budget", "cost", "token", "flag", "by_person", "waiting",
    "review_", "failed", "round", "file", ".zip",
]  # fmt: skip


def test_a_viewer_gets_nothing_private_from_any_new_address(many):
    allowed = {
        "dashboard": many.viewer.get(f"{many.base}/dashboard"),
        "results": many.viewer.get(f"{many.base}/results?page_size=100"),
        "csv": many.viewer.get(f"{many.base}/results/csv"),
    }
    for name, reply in allowed.items():
        assert reply.status_code == 200
        # Team names are public. Everything else is searched for private words.
        words = reply.text
        for team in SPECIAL:
            words = words.replace(json.dumps(team, ensure_ascii=False), "").replace(team, "")
        found = [h for h in HIDDEN if h.lower() in words.lower()]
        assert found == [], name
    assert set(allowed["dashboard"].json()) == {
        "total", "statuses", "provisional", "published_at", "rubric_version", "scores",
    }  # fmt: skip
    body = allowed["results"].json()
    assert {key for row in body["items"] for key in row} == PUBLIC
    assert set(body) == {"items", "total", "page", "page_size", "provisional", "rubric_version"}
    assert allowed["csv"].text.splitlines()[0].lstrip("\ufeff") == (
        "Rank,Team,Status,Final score,Score is,Rubric version"
    )
    refused = ["/usage", "/audit", "/audit/verify", f"{many.base}/calibration"]
    assert [many.viewer.get(p).status_code for p in refused] == [403] * 4


def test_held_and_failed_projects_look_like_waiting_ones_to_a_viewer(many):
    waiting = PLAN["QUEUED"] + PLAN["ON_HOLD"] + PLAN["FAILED"]
    counts = {s["status"]: s["count"] for s in many.dashboard(many.viewer)["statuses"]}
    assert counts["QUEUED"] == waiting and not {"ON_HOLD", "FAILED"} & counts.keys()
    assert sum(counts.values()) == 200
    assert len(many.all("status=QUEUED", many.viewer)) == waiting
    # A team is disqualified only as a copy, so a Viewer does not get that word either.
    assert counts["NOT_RANKED"] == PLAN["DISQUALIFIED"]
    old = many.viewer.get(f"{many.base}/submissions?page_size=100").json()["items"]
    assert not {r["status"] for r in old} & {"ON_HOLD", "FAILED", "DISQUALIFIED"}
    path = f"{many.base}/submissions?status="
    assert many.viewer.get(path + "NOT_RANKED").json()["total"] == PLAN["DISQUALIFIED"]
    assert many.viewer.get(path + "DISQUALIFIED").json()["total"] == 0
    for status in ("ON_HOLD", "FAILED", "DISQUALIFIED"):
        assert many.results(f"status={status}", many.viewer)["total"] == 0


def test_a_viewer_cannot_find_out_scores_by_sorting_or_filtering(many):
    """Before publishing, no order and no filter may say anything about a score."""
    plain = [r["id"] for r in many.all("", many.viewer)]
    for sort in ("score", "rank", "gap", "judge_a", "judge_b"):
        for down in ("false", "true"):
            query = f"sort={sort}&descending={down}"
            assert [r["id"] for r in many.all(query, many.viewer)] == plain
            assert [r["Team"] for r in many.csv(query, many.viewer)] == [
                r["Team"] for r in many.csv("", many.viewer)
            ]
    for query in ("has=score", "has=judges", "score_min=0", "score_max=100", "gap_min=0"):
        assert many.results(query, many.viewer)["total"] == 0


def test_after_publishing_a_viewer_gets_scores_but_no_judges(many, superuser):
    with superuser.begin() as raw:
        raw.execute(text("UPDATE hackathons SET status = 'PUBLISHED', published_at = now()"))
    rows = many.all("has=score&sort=rank", many.viewer)
    assert len(rows) == 148 and rows[0]["rank"] == 1 and set(rows[0]) == PUBLIC
    assert many.results("has=judges", many.viewer)["total"] == 0
    assert many.results("gap_min=0", many.viewer)["total"] == 0
    words = many.viewer.get(f"{many.base}/results/csv").text.lower()
    assert "judge" not in words and "gap" not in words and "held" not in words


def test_a_reviewer_gets_results_but_no_cost_and_only_when_assigned(many, as_role):
    assert many.results("", many.reviewer)["items"][0].keys() >= {"judge_a", "gap", "reasons"}
    other, _ = as_role(Role.REVIEWER, "other@example.com")
    for name in ("dashboard", "results", "results/csv"):
        assert other.get(f"{many.base}/{name}").status_code == 404


# --- Point 4: the CSV file ---------------------------------------------------------------------


def test_the_csv_file_has_the_same_rows_and_numbers_as_the_page(many):
    for client in (many.admin, many.reviewer, many.viewer):
        for query in ("", "status=NEEDS_REVIEW", "has=score&sort=rank", "search=orbit&sort=gap"):
            page, file = many.all(query, client), many.csv(query, client)
            assert [r["Team"].removeprefix("'") for r in file] == [r["team_name"] for r in page]
            for row, cells in zip(page, file, strict=True):
                expect = {"Final score": row["score"], "Rank": row["rank"]}
                if client is not many.viewer:
                    expect |= {"Judge A": row["judge_a"], "Judge B": row["judge_b"]}
                    expect |= {"Gap": row["gap"]}
                for name, value in expect.items():
                    assert (float(cells[name]) if cells[name] else None) == value
    log = many.admin.get("/audit?action=RESULTS_EXPORTED").json()
    assert log["total"] == 12 and log["items"][-1]["after"] == {"rows": 200, "provisional": True}


NASTY = [
    "=1+1", "+1", "-1", "@SUM(A1)", '=HYPERLINK("http://example.com")', "  =1+1",
    "\uff1d1+1", "\uff0b1", "\uff0d1", "\uff201", '=cmd|" /C calc"!A0', "-2+3+cmd|'x'!A0",
]  # fmt: skip


@pytest.mark.parametrize("team", NASTY)
def test_a_team_name_can_never_run_as_a_formula(ready, team, as_role):
    admin, own = ready()
    assert admin.upload(own, team, project("ant")).status_code == 201
    viewer, person = as_role(Role.VIEWER)
    admin.put(f"/hackathons/{own}/members/{person}")
    for client in (admin, viewer):
        raw = client.get(f"/hackathons/{own}/results/csv").content.decode("utf-8-sig")
        cell = next(csv.DictReader(io.StringIO(raw)))["Team"]
        assert cell == "'" + team.strip()
        # No cell of the whole file starts with a dangerous character, in any column.
        for row in csv.reader(io.StringIO(raw)):
            assert not [c for c in row if c.lstrip()[:1] in tuple("=+-@\uff1d\uff0b\uff0d\uff20")
                        and c.strip()]  # fmt: skip


@pytest.mark.parametrize(
    "team", ["Plain", 'With "quotes", commas; and = inside', "小明 & నవీన్", "a-b"]
)
def test_normal_names_stay_as_they_are(ready, team):
    admin, own = ready()
    admin.upload(own, team, project("ant"))
    raw = admin.get(f"/hackathons/{own}/results/csv").content.decode("utf-8-sig")
    assert next(csv.DictReader(io.StringIO(raw)))["Team"] == team


def test_empty_cells_stay_empty(many):
    assert safe_cell("") == ""
    rows = many.csv()
    for row in rows:
        assert "'" not in {value for name, value in row.items() if name != "Team"}
        assert bool(row["Reasons for review"]) == (row["Status"] == "Needs review" or
                                                   row["Decided by"] == "Person")  # fmt: skip


@pytest.mark.parametrize("cell", ["  =1+1", "\t@x", "\u00a0+1", "\r=1", "\n-1", "\tplain"])
def test_hidden_spaces_do_not_help_a_formula(cell):
    """Team names cannot start like this, because they are trimmed. The rule does not rely on it."""
    assert safe_cell(cell) == "'" + cell


# --- Sorting, filters and point 8: speed -------------------------------------------------------


@pytest.mark.parametrize("sort", ["score", "judge_a", "judge_b", "gap", "rank"])
def test_sorting_puts_rows_without_a_value_last(many, sort):
    for down in (False, True):
        values = [r[sort] for r in many.all(f"sort={sort}&descending={str(down).lower()}")]
        known = [v for v in values if v is not None]
        assert known == sorted(known, reverse=down)
        assert values == known + [None] * (200 - len(known))


@pytest.mark.parametrize("query", [
    "sort=password", "status=NOPE", "page_size=101", "page=0", "score_min=-1", "score_max=1000",
    "has=x", "gap_min=abc", "search=" + "x" * 121,
])  # fmt: skip
def test_wrong_filters_are_refused(many, query):
    assert many.admin.get(f"{many.base}/results?{query}").status_code == 422


def test_results_stay_fast_with_200_teams(many, db):
    """Few database queries, whatever the number of teams, and quick answers."""
    small = str(
        seed(db, db.scalar(text("SELECT id FROM users WHERE role = 'ADMIN'")), "Small",
             {"AUTO_FINALISED": 3, "NEEDS_REVIEW": 1})
    )  # fmt: skip
    queries: list[str] = []
    engine = get_engine()

    def count(_c, _cur, statement, *_rest) -> None:
        queries.append(statement)

    sql_event.listen(engine, "before_cursor_execute", count)
    try:
        for name in ("results?page_size=100&sort=rank", "results/csv", "dashboard"):
            used = {}
            for own in (small, many.id):
                queries.clear()
                many.admin.get(f"/hackathons/{own}/{name}")
                used[own] = len(queries)
            assert used[many.id] == used[small] <= 30, (name, used)
            times = []
            for _ in range(5):
                started = time.perf_counter()
                reply = many.admin.get(f"{many.base}/{name}")
                times.append(time.perf_counter() - started)
                assert reply.status_code == 200 and "PRIVATE" not in reply.text
            print(  # noqa: T201
                f"SPEED {name}: {sorted(times)[2] * 1000:.0f} ms, {used[many.id]} queries"
            )
            assert sorted(times)[2] < 0.5, (name, times)
    finally:
        sql_event.remove(engine, "before_cursor_execute", count)
