"""Text, Markdown and CSV files."""

import csv
import io
import re
from dataclasses import dataclass

from app.reader.common import Document, Unreadable, table

# How many rows the judges can get. The Admin chooses. The column list is always there.
ROW_CHOICES = (0, 5, 20)
DEFAULT_ROWS = 5
_EXAMPLE = 60
# A text file never starts like this. The name of a file proves nothing.
_OTHER = (
    b"%PDF-", b"PK\x03\x04", b"PK\x05\x06", b"\x89PNG", b"GIF8", b"\xff\xd8\xff", b"MZ",
    b"\x7fELF", b"Rar!", b"7z\xbc\xaf", b"\xd0\xcf\x11\xe0", b"{\\rtf", b"\x1f\x8b", b"BZh",
    b"RIFF", b"\xca\xfe\xba\xbe", b"\xcf\xfa\xed\xfe",
)  # fmt: skip
NOT_TEXT = "This is not a text file, even if its name looks like one."


def decode(data: bytes) -> Document:
    if data.startswith(_OTHER):
        raise Unreadable(NOT_TEXT)
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            return Document(data.decode("utf-16"))
        except UnicodeDecodeError:
            raise Unreadable(NOT_TEXT) from None
    if b"\x00" in data:
        raise Unreadable(NOT_TEXT)
    try:
        return Document(data.decode("utf-8-sig"))
    except UnicodeDecodeError:
        text = data.decode("cp1252", "replace")
    strange = sum(c == "\ufffd" or (ord(c) < 32 and c not in "\t\r\n\f") for c in text)
    if strange > len(text) / 100:
        raise Unreadable(NOT_TEXT)
    return Document(text, ["This file does not use UTF-8. Check special letters such as é or ₹."])


# Tried in this order. A value like 007 is a code and not a number, so it stays text.
_TYPES = (
    ("whole number", re.compile(r"[+-]?(0|[1-9]\d{0,14})")),
    ("number", re.compile(r"[+-]?(0|[1-9]\d{0,14})([.,]\d+)?")),
    ("date", re.compile(r"\d{4}-\d\d-\d\d([T ]\d\d:\d\d.*)?|\d{1,2}[./]\d{1,2}[./]\d{2,4}")),
    ("yes or no", re.compile(r"true|false|yes|no", re.I)),
)


@dataclass
class _Column:
    name: str
    empty: int = 0
    example: str = ""
    possible: int = (1 << len(_TYPES)) - 1  # One bit for each type that still fits.

    def add(self, value: str) -> None:
        value = value.strip()
        if not value:
            self.empty += 1
            return
        self.example = self.example or value
        for bit, (_, pattern) in enumerate(_TYPES):
            if self.possible >> bit & 1 and not pattern.fullmatch(value):
                self.possible &= ~(1 << bit)

    @property
    def type(self) -> str:
        if not self.example:
            return "empty"
        fits = (name for bit, (name, _) in enumerate(_TYPES) if self.possible >> bit & 1)
        return next(fits, "text")

    def row(self) -> list[str]:
        example = " ".join(self.example.split())
        if len(example) > _EXAMPLE:
            example = example[:_EXAMPLE].rstrip() + "…"
        return [self.name, self.type, str(self.empty), example]


def _count(number: int, word: str) -> str:
    return f"{number:,} {word}{'' if number == 1 else 's'}"


def read_csv(data: bytes) -> Document:
    """A list of all columns, calculated from the whole file, and the first rows.

    The Preview in the browser reads this text again and knows the first line, so a change here
    needs the same change in frontend/src/features/problem/blocks.ts.
    """
    found = decode(data)
    text = found.text.replace("\r\n", "\n").replace("\r", "\n")
    try:
        dialect: type[csv.Dialect] = csv.Sniffer().sniff(text[:20_000], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    columns: list[_Column] = []
    first: list[list[str]] = []
    total = 0
    try:
        for number, row in enumerate(
            r for r in csv.reader(io.StringIO(text), dialect) if any(v.strip() for v in r)
        ):
            while len(columns) < len(row):
                place = len(columns)
                name = " ".join(row[place].split()) if number == 0 else ""
                # A column that only starts later was empty in all rows before.
                columns.append(_Column(name or f"Column {place + 1} (no name)", empty=total))
            if number == 0:
                continue
            total += 1
            for column, value in zip(columns, [*row, *[""] * len(columns)], strict=False):
                column.add(value)
            if total <= max(ROW_CHOICES):
                first.append(row)
    except csv.Error:
        raise Unreadable("This CSV file is damaged. Save it again as CSV.") from None
    if not columns:
        return Document("")

    listed = table([["Column", "Type", "Empty values", "Example"], *(c.row() for c in columns)])

    def shown(rows: int) -> str:
        if total <= rows:
            words = f"Showing all {_count(total, 'row')}."
        else:
            words = f"Showing the first {_count(rows, 'row')}." if rows else "No rows are shown."
        head = f"CSV data: {_count(total, 'row')} and {_count(len(columns), 'column')}. {words}"
        parts = [head, listed]
        if rows and total:
            parts.append(table([[c.name for c in columns], *first[:rows]]))
        return "\n\n".join(parts)

    choices = {str(n): shown(n) for n in ROW_CHOICES}
    return Document(choices[str(DEFAULT_ROWS)], found.notes, choices, total)
