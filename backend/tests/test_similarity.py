"""Partial copies and unrelated projects with the same framework.

scripts/measure-similarity.sh prints the scores. These tests keep the important results.
"""

import random
from itertools import combinations

import pytest
from mix import TYPICAL, blocks, corpus, partial, rename

from app.packer.fingerprint import fingerprint
from app.services.plagiarism import similarity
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
