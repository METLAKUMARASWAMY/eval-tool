"""Reads one uploaded file of a problem statement. Runs in a separate process with limits."""

import io
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from posixpath import splitext

from app.models.problem import FileKind
from app.packer.rules import Kind, classify
from app.packer.unzip import Entry, ZipLimits, list_zip, read_entries
from app.reader.common import MAX_CHARACTERS, Document, ReadLimits, Unreadable, clean
from app.reader.docx import read_docx
from app.reader.pdf import read_pdf
from app.reader.plain import decode, read_csv

KINDS = {
    ".pdf": FileKind.PDF, ".docx": FileKind.DOCX, ".txt": FileKind.TXT, ".md": FileKind.MD,
    ".markdown": FileKind.MD, ".csv": FileKind.CSV, ".zip": FileKind.ZIP,
}  # fmt: skip
CODE = (Kind.SOURCE, Kind.TEST, Kind.CONFIG, Kind.MANIFEST)
LISTED = 500
_PICTURES = {".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".bmp", ".ico", ".mp4", ".mp3"}


def kind_of(name: str) -> FileKind | None:
    return KINDS.get(splitext(name.lower())[1])


def check_start(kind: FileKind, start: bytes) -> None:
    """The first look at the real type, before the file is even stored for reading."""
    if kind == FileKind.PDF and b"%PDF-" not in start[:1024]:
        raise Unreadable("This is not a PDF file, even if its name ends in .pdf.")
    if kind in (FileKind.ZIP, FileKind.DOCX) and not start.startswith((b"PK\x03\x04", b"PK\x05")):
        name = "ZIP" if kind == FileKind.ZIP else "Word"
        raise Unreadable(f"This is not a {name} file, even if its name ends in .{kind.lower()}.")
    if kind in (FileKind.TXT, FileKind.MD, FileKind.CSV):
        decode(start[: len(start) - 4] if len(start) > 1000 else start)


@dataclass
class Part:
    """One document from a ZIP."""

    name: str
    kind: FileKind
    data: bytes = field(repr=False)
    text: str | None = None
    notes: list[str] = field(default_factory=list)
    problem: str | None = None
    rows: dict[str, str] = field(default_factory=dict)
    row_count: int = 0


@dataclass
class Result:
    text: str | None = None
    notes: list[str] = field(default_factory=list)
    rows: dict[str, str] = field(default_factory=dict)
    row_count: int = 0
    parts: list[Part] = field(default_factory=list)
    skipped: list[tuple[str, str]] = field(default_factory=list)
    skipped_total: int = 0
    code: list[str] = field(default_factory=list)
    starter: bytes | None = field(default=None, repr=False)


def _document(kind: FileKind, path: Path, limits: ReadLimits) -> Document:
    if kind == FileKind.DOCX:
        found = read_docx(path, limits)
    elif kind == FileKind.PDF:
        found = read_pdf(path.read_bytes(), limits.pages)
    elif kind == FileKind.CSV:
        found = read_csv(path.read_bytes())
    else:
        found = decode(path.read_bytes())
    found.text = clean(found.text)
    found.rows = {n: clean(text) for n, text in found.rows.items()}
    if not found.text.strip():
        raise Unreadable("There is no readable text in this file. Type or paste the text instead.")
    if len(found.text) > MAX_CHARACTERS:
        raise Unreadable("This file has far too much text. Paste only the part that is needed.")
    return found


def _why_not(path: str) -> str:
    kind, reason = classify(path)
    if splitext(path.lower())[1] in _PICTURES:
        return "Pictures and media are not used"
    if reason == "nested_archive_not_opened":
        return "Archive inside the ZIP, never opened"
    if reason == "secret_file":
        return "Can hold passwords or keys"
    if kind == Kind.DATA:
        return "Datasets are not used"
    return "This type of file is not used"


def _archive(path: Path, limits: ReadLimits, scratch: Path) -> Result:
    rules = ZipLimits(limits.file_bytes, limits.unpacked_bytes, 100, limits.entries)
    listing = list_zip(path, rules)
    result = Result()
    words = {
        "link_or_special_file": "Link, not a real file",
        "repeated_path": "Path is in the ZIP twice",
    }
    skipped = [(p, words.get(reason, reason)) for p, reason in listing.skipped]
    documents: dict[str, tuple[Entry, FileKind]] = {}
    code: list[Entry] = []
    for entry in sorted(listing.files, key=lambda e: e.path):
        kind, (rule, reason) = kind_of(entry.path), classify(entry.path)
        junk = rule == Kind.REMOVED and reason == "dependency_or_generated"
        if kind and kind != FileKind.ZIP and not junk:
            if len(documents) >= limits.files:
                skipped.append((entry.path, f"Only the first {limits.files} documents are read"))
            else:
                documents[entry.path] = (entry, kind)
        elif rule in CODE:
            code.append(entry)
        else:
            skipped.append((entry.path, _why_not(entry.path)))
    chosen = [entry for entry, _ in documents.values()]
    for entry, data in read_entries(path, chosen, rules, limits.file_bytes):
        kind = documents[entry.path][1]
        part = Part(entry.path, kind, data or b"")
        try:
            if data is None:
                raise Unreadable("This file is too large.")
            check_start(kind, data)
            scratch.write_bytes(data)
            found = _document(kind, scratch, limits)
            part.text, part.notes = found.text, found.notes
            part.rows, part.row_count = found.rows, found.row_count
        except Unreadable as error:
            part.problem = str(error)
        finally:
            scratch.unlink(missing_ok=True)
        result.parts.append(part)
    if any(classify(e.path)[0] == Kind.SOURCE for e in code):
        result.starter = _starter(path, code, rules, result, skipped)
    else:
        skipped += [(e.path, "Settings without any code are not used") for e in code]
    if not result.parts and not result.code:
        raise Unreadable(
            "Nothing in this ZIP can be used. It needs a PDF, DOCX, TXT, MD or CSV file, or code."
        )
    skipped.sort()
    result.skipped, result.skipped_total = skipped[:LISTED], len(skipped)
    return result


def _starter(
    path: Path, code: list[Entry], rules: ZipLimits, result: Result, skipped: list[tuple[str, str]]
) -> bytes:
    """A new ZIP with only the code files. It is used only if the Admin chooses it."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for entry, data in read_entries(path, code, rules):
            if data is None:
                skipped.append((entry.path, "Larger than 1 MB"))
                continue
            info = zipfile.ZipInfo(entry.path, (2026, 1, 1, 0, 0, 0))
            info.compress_type, info.external_attr = zipfile.ZIP_DEFLATED, 0o644 << 16
            archive.writestr(info, data)
            result.code.append(entry.path)
    return out.getvalue()


def read_file(path: Path, kind: str, limits: ReadLimits, scratch: Path) -> Result:
    if FileKind(kind) == FileKind.ZIP:
        return _archive(path, limits, scratch)
    found = _document(FileKind(kind), path, limits)
    return Result(found.text, found.notes, found.rows, found.row_count)
