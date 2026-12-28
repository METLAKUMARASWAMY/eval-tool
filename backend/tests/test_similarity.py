"""Partial copies and unrelated projects with the same framework.

scripts/measure-similarity.sh prints the scores. These tests keep the important results.
"""

import random
from itertools import combinations
from uuid import uuid4

import pytest
from mix import TYPICAL, blocks, corpus, partial, rename
from sqlalchemy import text as sql

from app.models import Role
from app.packer.fingerprint import fingerprint
from app.services.plagiarism import Project, compare, similarity
from tests.conftest import make_zip

SMALL = corpus()


def score(a: dict[str, str], b: dict[str, str]) -> float:
    prints = [{p[0] for file in fingerprint(x).values() for p in file} for x in (a, b)]
    return float(similarity(*prints))


def test_unrelated_projects_stay_far_below_the_limit():
    scores = [score(SMALL[a], SMALL[b]) for a, b in combinations(SMALL, 2)]
    assert len(scores) == 55 and max(scores) < 35


def test_a_project_with_70_percent_copied_code_is_always_found():
    source = SMALL["flask-library"]
    for name in ("flask-parking", "flask-habits", "flask-polls", "flask-recipes", "flask-clinic"):
        for number in range(5):
            rng = random.Random(number)
            text, real = partial(blocks(source), blocks(SMALL[name]), 70, rng)
            assert 60 < real < 80
            assert score(source, {"app.py": rename(text)}) >= 50


@pytest.mark.parametrize("share", [30, 50, 70])
def test_partial_copy_through_the_whole_app(ready, work, share):
    admin, hackathon = ready()
    base = f"/hackathons/{hackathon}"
    rng = random.Random(TYPICAL[share])
    text, _ = partial(blocks(SMALL["flask-library"]), blocks(SMALL["flask-parking"]), share, rng)
    ids = {}
    for team, files in {
        "Original": SMALL["flask-library"],
        "Copy": {"app.py": rename(text)},
        "Unrelated": SMALL["flask-clinic"],
    }.items():
        ids[team] = admin.upload(hackathon, team, make_zip(files)).json()["id"]
    work()
    admin.post(f"{base}/close")
    work()
    assert admin.get(f"{base}/setup").json()["similarity_threshold"] == 50  # The approved limit.
    status = {t: admin.get(f"{base}/submissions/{i}").json()["status"] for t, i in ids.items()}
    expected = "QUEUED" if share == 30 else "ON_HOLD"
    assert status == {"Original": expected, "Copy": expected, "Unrelated": "QUEUED"}
    seen = admin.get(f"{base}/plagiarism").json()
    if share == 30:
        # 41.7%: only shown to the Admin, in its own list.
        assert seen["matches"] == [] and [p["similarity"] for p in seen["similar"]] == [41.7]
    else:
        assert len(seen["matches"]) == 1 and seen["similar"] == []


def test_similar_pairs_are_only_information(ready, work, llm, as_role, superuser):
    """From 40% up to 50%: the Admin sees the pair, and nothing else happens."""
    admin, hackathon = ready()
    base = f"/hackathons/{hackathon}"
    rng = random.Random(TYPICAL[30])
    text, _ = partial(blocks(SMALL["flask-library"]), blocks(SMALL["flask-parking"]), 30, rng)
    ids = [
        admin.upload(hackathon, team, make_zip(files)).json()["id"]
        for team, files in {
            "Original": SMALL["flask-library"],
            "Copy": {"app.py": rename(text)},
        }.items()
    ]
    work()
    admin.post(f"{base}/close")
    work()
    seen = admin.get(f"{base}/plagiarism").json()
    pair = seen["similar"][0]
    assert (seen["matches"], seen["similar_from"], pair["similarity"]) == ([], 40, 41.7)
    assert {pair["a"]["id"], pair["b"]["id"]} == set(ids)
    code = admin.get(f"{base}/plagiarism/{pair['id']}/code")
    assert code.status_code == 200 and code.json()["regions"][0]["shared"] > 0
    # It does not work through the address of another hackathon.
    other = admin.post(
        "/hackathons", {"name": "Other", "problem_statement": "Other", "confirmed": True}
    ).json()["id"]
    assert admin.get(f"/hackathons/{other}/plagiarism/{pair['id']}/code").status_code == 404

    # Nothing is held, no decision is possible or needed, and both are evaluated.
    body = {"decision": "CLEAR", "reason": "x" * 40, "match_ids": [pair["id"]]}
    assert admin.post(f"{base}/submissions/{ids[0]}/decision", body).status_code == 409
    assert "hold" not in " ".join(admin.get(f"{base}/publish").json()["blockers"])
    plan = admin.get(f"{base}/evaluation").json()["plan"]
    assert plan["projects"] == 2
    start = {"projects": 2, "max_budget_usd": 10}
    assert admin.post(f"{base}/evaluation", start).status_code == 200
    work()
    assert len(llm.requests) >= 4
    rows = admin.get(f"{base}/submissions").json()["items"]
    assert {r["status"] for r in rows} <= {"AUTO_FINALISED", "NEEDS_REVIEW"}
    with superuser.begin() as db:
        assert db.scalar(sql("SELECT count(*) FROM plagiarism_matches")) == 0

    # Reviewers and Viewers get no trace of it.
    for role in (Role.REVIEWER, Role.VIEWER):
        client, own = as_role(role)
        admin.put(f"{base}/members/{own}")
        assert client.get(f"{base}/plagiarism").status_code == 403
        assert client.get(f"{base}/plagiarism/{pair['id']}/code").status_code == 403
        paths = [f"{base}/submissions", f"{base}/submissions/{ids[0]}", base]
        if role == Role.REVIEWER:
            paths += [f"{base}/reviews", f"{base}/submissions/{ids[0]}/reviews"]
        for path in paths:
            words = client.get(path).text.lower()
            assert "similar" not in words and "41.7" not in words


def test_the_limits_for_similar_pairs():
    def found(shared: int, size: int = 1000, limit: int = 50) -> list[tuple[str, str]]:
        a = Project(uuid4(), "a", "a", frozenset(range(size)))
        b = Project(uuid4(), "b", "b", frozenset({*range(shared), *range(50_000, 70_000)}))
        return [(m.reason, str(m.similarity)) for m in compare([a, b], set(), limit)]

    assert found(399) == []
    assert found(400) == [("SIMILAR", "40.0")]
    assert found(499) == [("SIMILAR", "49.9")]
    assert found(4999, 10_000) == [("SIMILAR", "49.9")]  # 49.99% is never shown as 50.0%.
    assert found(500) == [("PLAGIARISM", "50.0")]
    # A hackathon with another limit: up to that limit, and nothing if the limit is lower.
    assert found(600, limit=70) == [("SIMILAR", "60.0")]
    assert found(420, limit=40) == [("PLAGIARISM", "42.0")]
