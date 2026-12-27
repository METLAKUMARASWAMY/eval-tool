"""Checks that the evidence a judge names is really in the packed project."""

import re
from typing import Any

_HEADER = re.compile(r"^=== FILE: (.+) \([a-z_]+, \d+ lines\) ===$")
_LINE = re.compile(r"^ *(\d+) \| (.*)$")
_RANGE = re.compile(r"^(\d{1,7})(?:-(\d{1,7}))?$")
MIN_QUOTE = 3  # A single bracket proves nothing.


def packed_files(text: str) -> dict[str, dict[int, str]]:
    """The files of a packed project, with their line numbers."""
    files: dict[str, dict[int, str]] = {}
    current: dict[int, str] | None = None
    for row in text.split("\n"):
        # Submitted lines always start with a number, so they cannot look like a header.
        if header := _HEADER.match(row):
            current = files.setdefault(header[1], {})
        elif current is not None and (line := _LINE.match(row)):
            current[int(line[1])] = line[2]
    return files


def _plain(text: str) -> str:
    return " ".join(text.replace("<\\", "<").split())


def _quote(text: str) -> str:
    """Judges sometimes copy the line numbers of the packed file as well."""
    return _plain("\n".join(re.sub(r"^\s*\d+ \| ", "", line) for line in text.split("\n")))


def is_valid(evidence: dict[str, Any], files: dict[str, dict[int, str]]) -> bool:
    if evidence["type"] == "missing":
        return all(path in files for path in evidence["looked_in"])
    lines, where = files.get(evidence["file"]), _RANGE.match(evidence["lines"])
    if not lines or not where:
        return False
    first, last = int(where[1]), int(where[2] or where[1])
    if first > last or first not in lines or last not in lines:
        return False
    quote = _quote(evidence["quote"])
    shown = _plain(" ".join(lines.get(number, "") for number in range(first, last + 1)))
    return len(quote.replace(" ", "")) >= MIN_QUOTE and quote in shown
