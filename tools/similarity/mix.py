"""Builds partly copied projects from the small projects in projects/."""

import random
import re
from pathlib import Path

PROJECTS = Path(__file__).resolve().parent / "projects"
# Mixes whose similarity is close to the middle value of all 500 for that share.
TYPICAL = {30: 88, 50: 75, 70: 162}
WORDS = re.compile(r"[a-z_][A-Za-z_]{2,}")


def corpus() -> dict[str, dict[str, str]]:
    return {
        folder.name: {f.name: f.read_text() for f in sorted(folder.iterdir())}
        for folder in sorted(PROJECTS.iterdir())
        if folder.is_dir()
    }


def blocks(files: dict[str, str]) -> list[str]:
    """The project in pieces: whole functions, classes and groups of statements."""
    (text,) = files.values()
    return [b for b in re.split(r"\n\s*\n(?=\S)", text) if b.strip()]


def size(items: list[str]) -> int:
    return sum(1 for b in items for line in b.split("\n") if line.strip())


def rename(text: str) -> str:
    """Rename functions, variables and parameters that the project defines itself."""
    own = set(re.findall(r"(?:def|class|function|const|let)\s+([A-Za-z_]\w*)", text))
    own |= set(re.findall(r"^\s*([a-z_]\w*)\s*=(?!=)", text, re.M))
    own = {name for name in own if len(name) > 2}
    return WORDS.sub(lambda m: f"{m[0]}_x" if m[0] in own else m[0], text)


def pick(items: list[str], lines: float, rng: random.Random) -> list[str]:
    """Random pieces with about this many lines."""
    chosen: list[str] = []
    for block in rng.sample(items, len(items)):
        if abs(size([*chosen, block]) - lines) < abs(size(chosen) - lines):
            chosen.append(block)
    return chosen


def partial(source: list[str], own: list[str], share: int, rng: random.Random) -> tuple[str, float]:
    """A project with this share of copied lines. Return it with the share it really has."""
    total = min(size(source), size(own))
    copied, rest = pick(source, total * share / 100, rng), pick(own, total * (1 - share / 100), rng)
    pieces = copied + rest
    rng.shuffle(pieces)
    return "\n\n\n".join(pieces), 100 * size(copied) / size(pieces)
