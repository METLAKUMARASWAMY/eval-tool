"""Compares every kept project of one hackathon with every other one."""

import json
import zlib
from collections import Counter, defaultdict
from collections.abc import Collection
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from itertools import combinations
from typing import Any
from uuid import UUID

from app.packer.fingerprint import Print

# With only a few projects, "more than half" would hide a copy made by most of them.
COMMON_FROM_PROJECTS = 10
MAX_REGIONS = 40


@dataclass(frozen=True)
class Project:
    id: UUID
    zip_sha256: str
    content_sha256: str
    prints: frozenset[int]


@dataclass(frozen=True)
class Match:
    a: UUID
    b: UUID
    reason: str
    similarity: Decimal


def ignored_prints(projects: Collection[Project], starter: Collection[int]) -> set[int]:
    """Starter code, and code found in more than half of the projects."""
    ignored = set(starter)
    if len(projects) >= COMMON_FROM_PROJECTS:
        seen = Counter(p for project in projects for p in project.prints)
        ignored |= {p for p, count in seen.items() if count * 2 > len(projects)}
    return ignored


def similarity(a: Collection[int], b: Collection[int]) -> Decimal:
    first, second = set(a), set(b)
    smaller = min(len(first), len(second))
    if not smaller:
        return Decimal("0.0")
    share = Decimal(len(first & second)) * 100 / Decimal(smaller)
    return share.quantize(Decimal("0.1"), ROUND_HALF_UP)


SIMILAR = "SIMILAR"
# From here up to the limit of the hackathon, the Admin sees a pair for information.
SIMILAR_FROM = 40


def compare(
    projects: list[Project],
    ignored: set[int],
    threshold: int,
    starter: frozenset[int] = frozenset(),
) -> list[Match]:
    """Matches at or above the limit. The reason SIMILAR marks pairs a little below it.

    Two teams that both handed in only the starter code did not copy from each other.
    """
    cleaned = {p.id: p.prints - ignored for p in projects}
    matches = []
    for one, two in combinations(sorted(projects, key=lambda p: p.id), 2):
        if one.zip_sha256 == two.zip_sha256 or one.content_sha256 == two.content_sha256:
            if not (one.prints and one.prints <= starter):
                matches.append(Match(one.id, two.id, "DUPLICATE", Decimal("100.0")))
            continue
        a, b = cleaned[one.id], cleaned[two.id]
        smaller = min(len(a), len(b))
        # Compare whole numbers, so 49.96% is never rounded up to the limit.
        shared = len(a & b) * 100
        if smaller and shared >= threshold * smaller:
            matches.append(Match(one.id, two.id, "PLAGIARISM", similarity(a, b)))
        elif smaller and shared >= SIMILAR_FROM * smaller:
            shown = min(similarity(a, b), threshold - Decimal("0.1"))
            matches.append(Match(one.id, two.id, SIMILAR, shown))
    return matches


def store_sources(sources: dict[str, str], prints: dict[str, list[Print]]) -> bytes:
    data = {path: {"text": text, "prints": prints[path]} for path, text in sources.items()}
    return zlib.compress(json.dumps(data, separators=(",", ":")).encode())


def load_sources(blob: bytes) -> dict[str, dict[str, Any]]:
    data: dict[str, dict[str, Any]] = json.loads(zlib.decompress(blob))
    return data


def _merge(ranges: list[tuple[int, int]]) -> list[list[int]]:
    merged: list[list[int]] = []
    for start, end in sorted(ranges):
        if merged and start <= merged[-1][1] + 1:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    return merged


def regions(blob_a: bytes, blob_b: bytes, ignored: set[int]) -> list[dict[str, Any]]:
    """For each file of A, the file of B that shares most with it, and the matching lines."""

    def index(blob: bytes) -> dict[int, dict[str, list[tuple[int, int]]]]:
        found: dict[int, dict[str, list[tuple[int, int]]]] = defaultdict(lambda: defaultdict(list))
        for path, item in load_sources(blob).items():
            for value, start, end in item["prints"]:
                if value not in ignored:
                    found[value][path].append((start, end))
        return found

    first, second = index(blob_a), index(blob_b)
    shared: dict[str, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    for value in first.keys() & second.keys():
        for file_a in first[value]:
            for file_b in second[value]:
                shared[file_a][file_b].append(value)
    result: list[dict[str, Any]] = []
    for file_a, others in shared.items():
        file_b = max(sorted(others), key=lambda name: (len(others[name]), name == file_a))
        values = others[file_b]
        result.append(
            {
                "file_a": file_a,
                "file_b": file_b,
                "shared": len(values),
                "lines_a": _merge([r for v in values for r in first[v][file_a]]),
                "lines_b": _merge([r for v in values for r in second[v][file_b]]),
            }
        )
    result.sort(key=lambda r: (-r["shared"], r["file_a"]))
    return result[:MAX_REGIONS]
