#!/usr/bin/env python3
# ruff: noqa: S311, T201
"""Measures the plagiarism check with partly copied and with unrelated projects.

Run it with scripts/measure-similarity.sh. It uses the real packer code and changes no setting.

"50% copied" means: half of the lines of the new project come from another team, and the other half
is the team's own code. Whole functions are copied, like people do it.
"""

import random
import sys
from collections.abc import Iterator
from itertools import combinations, permutations
from statistics import median

from mix import blocks, corpus, partial, rename

from app.packer.fingerprint import fingerprint
from app.services.plagiarism import similarity

SHARES, TRIES, LIMIT = (30, 50, 70), 10, 50


def score(a: dict[str, str], b: dict[str, str]) -> float:
    prints = [{p[0] for file in fingerprint(x).values() for p in file} for x in (a, b)]
    return float(similarity(*prints))


def partial_scores(
    projects: dict[str, dict[str, str]], share: int, renamed: bool
) -> Iterator[tuple[float, float]]:
    """(Real share, similarity) for all pairs with the same framework, several times each."""
    for one, two in permutations(projects, 2):
        if one.split("-")[0] != two.split("-")[0]:
            continue
        for number in range(TRIES):
            rng = random.Random(f"{one} {two} {share} {number}")
            text, real = partial(blocks(projects[one]), blocks(projects[two]), share, rng)
            name = next(iter(projects[two]))
            yield real, score(projects[one], {name: rename(text) if renamed else text})


def main() -> int:
    projects = corpus()
    print("1. Unrelated projects, same framework (similarity in %)\n")
    pairs = sorted(
        ((score(projects[a], projects[b]), a, b) for a, b in combinations(projects, 2)),
        reverse=True,
    )
    for group in ("flask", "express", "different"):
        rows = [
            (value, a, b)
            for value, a, b in pairs
            if (a.split("-")[0] if a.split("-")[0] == b.split("-")[0] else "different") == group
        ]
        values = [row[0] for row in rows]
        print(
            f"{group:10} {len(rows):3} pairs   lowest {min(values):5.1f}   "
            f"middle {median(values):5.1f}   highest {max(values):5.1f}   "
            f"at or above {LIMIT}: {sum(v >= LIMIT for v in values)}"
        )
        for value, a, b in rows if group != "different" else rows[:3]:
            print(f"             {value:5.1f}  {a} / {b}")
        print()

    print("2. Partly copied projects compared with the project they copied from\n")
    print("copied  names    projects  real share  lowest  middle  highest    share at or above")
    print(
        "                                                                  40    45    50 (limit)"
    )
    for renamed in (False, True):
        for share in SHARES:
            found = list(partial_scores(projects, share, renamed))
            real, values = [f[0] for f in found], [f[1] for f in found]
            held = [
                100 * sum(v >= limit for v in values) / len(values) for limit in (40, 45, LIMIT)
            ]
            print(
                f"{share:5}%  {'changed' if renamed else 'kept':8}{len(values):8}"
                f"{median(real):11.1f}{min(values):8.1f}{median(values):8.1f}{max(values):9.1f}"
                + "".join(f"{h:5.0f}%" for h in held)
            )
    return 0


if __name__ == "__main__":
    sys.exit(main())
