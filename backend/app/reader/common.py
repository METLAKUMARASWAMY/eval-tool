"""What every reader needs. Nothing here runs, renders or loads anything from a file."""

import re
import unicodedata
from dataclasses import dataclass, field

from app.packer.unzip import UnsafeZip

MAX_CHARACTERS = 1_000_000
BULLET = re.compile(r"^[•●▪◦‣·○■]\s*")


class Unreadable(UnsafeZip):
    """The message is shown to the Admin, so it says what is wrong and what to do."""


@dataclass
class Document:
    text: str
    notes: list[str] = field(default_factory=list)
    # Only for CSV: the text with 0, 5 or 20 rows, and how many rows the file has.
    rows: dict[str, str] = field(default_factory=dict)
    row_count: int = 0


@dataclass(frozen=True)
class ReadLimits:
    file_bytes: int
    pages: int
    unpacked_bytes: int
    entries: int
    files: int


def clean(text: str) -> str:
    """Normal line ends, no hidden control characters and no long empty parts."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\f", "\n").replace("\x0b", "\n")
    text = "".join(c for c in text if c in "\n\t" or unicodedata.category(c) not in ("Cc", "Cs"))
    text = "\n".join(line.rstrip() for line in text.split("\n"))
    return re.sub(r"\n{3,}", "\n\n", text).strip("\n")


def cell(value: str) -> str:
    """One cell of a table on one line. A bar would look like the next cell."""
    return " ".join(value.split()).replace("|", "\\|")


def table(rows: list[list[str]]) -> str:
    """A table that people and models can both read."""
    width = max((len(r) for r in rows), default=0)
    if not width:
        return ""
    lines = [f"| {' | '.join(cell(v) for v in [*r, *[''] * (width - len(r))])} |" for r in rows]
    return "\n".join([lines[0], "|" + " --- |" * width, *lines[1:]])
