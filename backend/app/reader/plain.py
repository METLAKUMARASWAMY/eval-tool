"""Text, Markdown and CSV files."""

import csv
import io

from app.reader.common import Document, Unreadable, table

CSV_ROWS = 20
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


def read_csv(data: bytes) -> Document:
    """The column names and the first rows. Judges do not need the whole data."""
    found = decode(data)
    text = found.text.replace("\r\n", "\n").replace("\r", "\n")
    try:
        dialect: type[csv.Dialect] = csv.Sniffer().sniff(text[:20_000], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    try:
        rows = [r for r in csv.reader(io.StringIO(text), dialect) if any(v.strip() for v in r)]
    except csv.Error:
        raise Unreadable("This CSV file is damaged. Save it again as CSV.") from None
    if not rows:
        return Document("")
    notes = list(found.notes)
    more = len(rows) - 1 - CSV_ROWS
    shown = table(rows[: CSV_ROWS + 1])
    if more > 0:
        notes.append(
            f"Only the column names and the first {CSV_ROWS} of {len(rows) - 1:,} rows are used."
        )
        shown += f"\n\n({more:,} more rows are not shown.)"
    return Document(shown, notes)
