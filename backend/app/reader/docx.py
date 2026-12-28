"""Reads the text of a Word file. Macros, pictures, links and embedded files are never opened.

A Word file is a ZIP with XML inside. The XML is read piece by piece with a parser that stops at
the first document type definition, so entity tricks ("billion laughs", external files) cannot work.
"""

import re
from collections import defaultdict
from collections.abc import Callable
from pathlib import Path

# Definitions and entities are refused in _parse().
from xml.parsers import expat  # nosec B407

from app.packer.unzip import ZipLimits, list_zip, read_entries
from app.reader.common import BULLET, Document, ReadLimits, Unreadable, table

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main "
MC = "http://schemas.openxmlformats.org/markup-compatibility/2006 "
BAD = "This Word file is damaged. Save it again in Word, or paste its text."
Attributes = dict[str, str]


def _refuse(*_: object) -> int:
    raise Unreadable("This Word file contains definitions that are not allowed.")


def _parse(
    data: bytes,
    start: Callable[[str, Attributes], None],
    end: Callable[[str], None] = lambda _: None,
    text: Callable[[str], None] = lambda _: None,
) -> None:
    parser = expat.ParserCreate(namespace_separator=" ")
    parser.buffer_text = True
    parser.StartDoctypeDeclHandler = parser.EntityDeclHandler = _refuse
    parser.ExternalEntityRefHandler = _refuse
    parser.StartElementHandler, parser.EndElementHandler = start, end
    parser.CharacterDataHandler = text
    try:
        parser.Parse(data, True)
    except expat.ExpatError:
        raise Unreadable(BAD) from None


def _heading_styles(data: bytes) -> dict[str, int]:
    """Style names are the same in every language version of Word, the IDs are not."""
    found: dict[str, int] = {}
    current = ""

    def start(name: str, attributes: Attributes) -> None:
        nonlocal current
        if name == W + "style":
            current = attributes.get(W + "styleId", "")
        elif name == W + "name" and current:
            value = attributes.get(W + "val", "").lower()
            if match := re.fullmatch(r"heading ([1-9])", value):
                found[current] = int(match[1])
            elif value == "title":
                found[current] = 1

    _parse(data, start)
    return found


def _numbered(data: bytes) -> set[tuple[str, str]]:
    """Which lists count 1, 2, 3. All others get a dash."""
    formats: dict[tuple[str, str], str] = {}
    lists: dict[str, str] = {}
    where = level = ""

    def start(name: str, attributes: Attributes) -> None:
        nonlocal where, level
        if name == W + "abstractNum":
            where = attributes.get(W + "abstractNumId", "")
        elif name == W + "num":
            where = "num " + attributes.get(W + "numId", "")
        elif name == W + "lvl":
            level = attributes.get(W + "ilvl", "0")
        elif name == W + "numFmt":
            formats[where, level] = attributes.get(W + "val", "")
        elif name == W + "abstractNumId" and where.startswith("num "):
            lists[where[4:]] = attributes.get(W + "val", "")

    _parse(data, start)
    return {
        (number, lvl)
        for number, abstract in lists.items()
        for (owner, lvl), kind in formats.items()
        if owner == abstract and kind not in ("bullet", "none")
    }


class _Body:
    """Turns the document into lines while it is read."""

    def __init__(self, headings: dict[str, int], numbered: set[tuple[str, str]]) -> None:
        self.headings, self.numbered = headings, numbered
        self.out: list[str] = []
        # A text box is a paragraph inside a paragraph, and a table can be inside a cell.
        self.paragraphs: list[dict[str, str]] = []
        self.tables: list[list[list[list[str]]]] = []
        self.counters: dict[tuple[str, str], int] = defaultdict(int)
        self.in_text = False
        self.skip = 0  # The second copy of a text box, for old programs.

    def write(self, line: str) -> None:
        if self.tables and self.tables[-1] and self.tables[-1][-1]:
            self.tables[-1][-1][-1].append(line)
        else:
            self.out.append(line)

    def start(self, name: str, attributes: Attributes) -> None:
        if name == MC + "Fallback" or self.skip:
            self.skip += 1
            return
        value = attributes.get(W + "val", "")
        here = self.paragraphs[-1] if self.paragraphs else None
        match name.removeprefix(W):
            case "p":
                self.paragraphs.append({"text": ""})
            case "tbl":
                self.tables.append([])
            case "tr" if self.tables:
                self.tables[-1].append([])
            case "tc" if self.tables and self.tables[-1]:
                self.tables[-1][-1].append([])
            case "t":
                self.in_text = True
            case "tab" if here is not None and not attributes:
                here["text"] += "\t"
            case "br" | "cr" if here is not None:
                here["text"] += "\n"
            case "noBreakHyphen" if here is not None:
                here["text"] += "-"
            case "pStyle" if here is not None:
                here["style"] = value
            case "ilvl" if here is not None:
                here["level"] = value
            case "numId" if here is not None and value != "0":
                here["list"] = value

    def text(self, data: str) -> None:
        if self.in_text and not self.skip and self.paragraphs:
            self.paragraphs[-1]["text"] += data

    def end(self, name: str) -> None:
        if self.skip:
            self.skip -= 1
            return
        match name.removeprefix(W):
            case "t":
                self.in_text = False
            case "p" if self.paragraphs:
                self._paragraph(self.paragraphs.pop())
            case "tbl" if self.tables:
                rows = [["\n".join(c) for c in row] for row in self.tables.pop() if row]
                self.write("\n" + table(rows) + "\n")

    def _paragraph(self, p: dict[str, str]) -> None:
        text = p["text"].strip()
        if not text:
            self.write("")
        elif level := self.headings.get(p.get("style", "")):
            self.write(f"\n{'#' * min(level + 1, 6)} {' '.join(text.split())}\n")
        elif number := p.get("list"):
            depth = p.get("level", "0")
            indent = "  " * min(int(depth) if depth.isdecimal() else 0, 8)
            mark = "-"
            if (number, depth) in self.numbered:
                self.counters[number, depth] += 1
                mark = f"{self.counters[number, depth]}."
            for key in [k for k in self.counters if k[0] == number and k[1] > depth]:
                del self.counters[key]  # A new item starts its own sub-list again.
            self.write(f"{indent}{mark} {text}")
        else:
            text = BULLET.sub("- ", text)  # Some programs write the sign as normal text.
            self.write(text + "\n" if not self.tables and text[:2] != "- " else text)


def read_docx(path: Path, limits: ReadLimits) -> Document:
    """The same safety rules as for every ZIP: sizes, paths, links and compression."""
    rules = ZipLimits(limits.file_bytes, limits.unpacked_bytes, 100, limits.entries)
    listing = list_zip(path, rules)
    if any(reason == "link_or_special_file" for _, reason in listing.skipped):
        raise Unreadable("This Word file contains a link to another file, which is not allowed.")
    wanted = ("[Content_Types].xml", "word/document.xml", "word/styles.xml", "word/numbering.xml")
    entries = [e for e in listing.files if e.path in wanted]
    parts: dict[str, bytes] = {}
    for entry, data in read_entries(path, entries, rules, limits.unpacked_bytes):
        parts[entry.path] = data or b""
    if "word/document.xml" not in parts or "[Content_Types].xml" not in parts:
        raise Unreadable("This is not a Word file, even if its name ends in .docx.")
    if b"macroEnabled" in parts["[Content_Types].xml"]:
        raise Unreadable("This Word file has macros. Save it as a normal .docx file.")
    body = _Body(
        _heading_styles(parts["word/styles.xml"]) if "word/styles.xml" in parts else {},
        _numbered(parts["word/numbering.xml"]) if "word/numbering.xml" in parts else set(),
    )
    _parse(parts["word/document.xml"], body.start, body.end, body.text)
    names = [e.path for e in listing.files]
    missing = [
        words
        for start, words in (
            ("word/media/", "pictures"), ("word/embeddings/", "embedded files"),
            ("word/charts/", "charts"), ("word/footnotes", "footnotes"),
            ("word/header", "page headers"), ("word/footer", "page footers"),
            ("word/comments", "comments"),
        )
        if any(n.startswith(start) for n in names)
    ]  # fmt: skip
    notes = [f"Not read: {', '.join(missing)}. Add anything important by hand."] if missing else []
    return Document("\n".join(body.out), notes)
