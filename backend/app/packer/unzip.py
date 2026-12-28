"""Reads untrusted ZIP files without ever writing their contents to disk."""

import re
import stat
import zipfile
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path

CHUNK = 64 * 1024
MAX_FILE_BYTES = 1_048_576
MAX_DIRECTORY_BYTES = 8 * 1_048_576
_DRIVE = re.compile(r"^[A-Za-z]:")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_METHODS = {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED}


class UnsafeZip(Exception):
    """The message is shown to the Admin, so it says what is wrong and what to do."""


@dataclass(frozen=True)
class ZipLimits:
    zip_bytes: int = 100 * 1_048_576
    unpacked_bytes: int = 500 * 1_048_576
    ratio: int = 100
    entries: int = 20_000


@dataclass
class Entry:
    path: str
    info: zipfile.ZipInfo


@dataclass
class Listing:
    files: list[Entry] = field(default_factory=list)
    skipped: list[tuple[str, str]] = field(default_factory=list)


def _checked_path(info: zipfile.ZipInfo) -> str:
    raw = info.orig_filename
    path = raw.replace("\\", "/")
    if _CONTROL.search(raw):
        raise UnsafeZip("A file name in this ZIP contains hidden characters.")
    if path.startswith("/") or _DRIVE.match(path):
        raise UnsafeZip("This ZIP contains an absolute file path, which is not allowed.")
    if ".." in path.split("/"):
        raise UnsafeZip(
            "This ZIP contains a file path that points outside its own folder (../), "
            "which is not allowed."
        )
    if len(path) > 1000:
        raise UnsafeZip("A file path in this ZIP is too long.")
    return "/".join(part for part in path.split("/") if part not in ("", "."))


def _check_directory_size(path: Path) -> None:
    """Python loads the whole file list into memory, so look at its size first."""
    with path.open("rb") as file:
        end = zipfile._EndRecData(file)  # type: ignore[attr-defined]
    if end is None:
        raise UnsafeZip("This file is damaged or is not a ZIP file.")
    if end[5] > MAX_DIRECTORY_BYTES:
        raise UnsafeZip("This ZIP contains too many files.")


def list_zip(path: Path, limits: ZipLimits) -> Listing:
    """Check the file list. Reading the contents checks the real sizes as well."""
    size = path.stat().st_size
    if size > limits.zip_bytes:
        raise UnsafeZip(f"This ZIP is larger than {limits.zip_bytes // 1_048_576} MB.")
    with path.open("rb") as file:
        if file.read(4) not in (b"PK\x03\x04", b"PK\x05\x06"):
            raise UnsafeZip("This is not a ZIP file, even if its name ends in .zip.")
    try:
        _check_directory_size(path)
        with zipfile.ZipFile(path) as archive:
            infos = archive.infolist()
    except (zipfile.BadZipFile, NotImplementedError, OSError, ValueError, OverflowError):
        raise UnsafeZip("This file is damaged or is not a ZIP file.") from None

    if len(infos) > limits.entries:
        raise UnsafeZip(f"This ZIP contains more than {limits.entries:,} files.")
    total = sum(info.file_size for info in infos)
    if total > limits.unpacked_bytes:
        raise UnsafeZip(f"This ZIP unpacks to more than {limits.unpacked_bytes // 1_048_576} MB.")
    if total > limits.ratio * size:
        raise UnsafeZip(
            f"This ZIP unpacks to more than {limits.ratio} times its size, like a zip bomb."
        )

    listing, seen = Listing(), set[str]()
    for info in infos:
        name = _checked_path(info)
        if info.flag_bits & 0x1:
            raise UnsafeZip("This ZIP is protected with a password. Upload it without one.")
        if info.is_dir() or not name:
            continue
        if info.compress_type not in _METHODS:
            raise UnsafeZip("This ZIP uses an unusual compression. Create it as a normal ZIP.")
        mode = info.external_attr >> 16
        if stat.S_IFMT(mode) not in (0, stat.S_IFREG):
            listing.skipped.append((name, "link_or_special_file"))
        elif name in seen:
            listing.skipped.append((name, "repeated_path"))
        else:
            seen.add(name)
            listing.files.append(Entry(name, info))
    return listing


def read_entries(
    path: Path, entries: list[Entry], limits: ZipLimits, file_bytes: int = MAX_FILE_BYTES
) -> Iterator[tuple[Entry, bytes | None]]:
    """Yield each file's bytes, or None when it is over the limit for one file (1 MB).

    Counts the bytes that really come out, because the sizes written in a ZIP can lie.
    """
    total = 0
    allowed = min(limits.unpacked_bytes, limits.ratio * path.stat().st_size)
    try:
        with zipfile.ZipFile(path) as archive:
            for entry in entries:
                data = bytearray()
                with archive.open(entry.info) as source:
                    while len(data) <= file_bytes and (chunk := source.read(CHUNK)):
                        data.extend(chunk)
                        total += len(chunk)
                        if total > allowed:
                            raise UnsafeZip("This ZIP unpacks to far more than it says.")
                yield entry, bytes(data) if len(data) <= file_bytes else None
    except (zipfile.BadZipFile, EOFError, OSError, ValueError, NotImplementedError, RuntimeError):
        raise UnsafeZip("Part of this ZIP is damaged or does not match its file list.") from None
    except zipfile.zlib.error:  # type: ignore[attr-defined]
        raise UnsafeZip("Part of this ZIP is damaged.") from None
