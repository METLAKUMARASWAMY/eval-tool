"""Reads the text of a PDF with PDFium. Scripts, forms, links and attached files are never used."""

from collections import Counter
from ctypes import byref
from dataclasses import dataclass

import pypdfium2 as pdfium  # type: ignore[import-untyped]
import pypdfium2.raw as raw  # type: ignore[import-untyped]

from app.reader.common import BULLET, Document, Unreadable

SCANNED = (
    "This PDF has no readable text. It is probably a scan or a picture. "
    "Type or paste the text instead."
)


@dataclass
class _Line:
    text: str
    left: float
    right: float
    bottom: float
    size: float


def _lines(page: pdfium.PdfTextPage) -> list[_Line]:
    """Lines as they are seen on the page. A wide space inside a line is the next column."""
    lines: list[_Line] = []
    box = raw.FS_RECTF()
    fresh = True
    for index in range(page.count_chars()):
        code = raw.FPDFText_GetUnicode(page.raw, index)
        char = chr(code) if 0 < code < 0x110000 and not 0xD800 <= code < 0xE000 else ""
        if char in "\r\n":
            fresh = True
            continue
        if not char or not raw.FPDFText_GetLooseCharBox(page.raw, index, byref(box)):
            continue
        left, right, bottom, size = box.left, box.right, box.bottom, abs(box.top - box.bottom)
        last = lines[-1] if lines else None
        if char.isspace():
            if last and not fresh and not last.text.endswith(" "):
                last.text += " "
            continue
        if last and abs(bottom - last.bottom) < 0.4 * max(size, 1) and left >= last.right - size:
            # Also when the PDF writes the cells of one row as separate pieces.
            if left - last.right > 0.65 * size:
                last.text = last.text.rstrip() + " | "
            elif fresh and not last.text.endswith(" "):
                last.text += " "
            last.text += char
            last.right = max(last.right, right)
        else:
            lines.append(_Line(char, left, right, bottom, size))
        fresh = False
    return lines


def _page_text(lines: list[_Line], normal: float) -> str:
    out: list[str] = []
    previous: _Line | None = None
    for line in lines:
        text = BULLET.sub("- ", line.text.strip())
        if not text:
            continue
        gap = previous.bottom - line.bottom if previous else 0
        if previous and (gap > 1.7 * max(line.size, previous.size) or gap < 0):
            out.append("")
        if line.size > 1.15 * normal and len(text) < 150 and " | " not in text:
            out += ["", f"## {text}", ""]
        else:
            out.append(text)
        previous = line
    return "\n".join(out)


def read_pdf(data: bytes, max_pages: int) -> Document:
    try:
        pdf = pdfium.PdfDocument(data)
    except pdfium.PdfiumError as error:
        if "password" in str(error).lower():
            raise Unreadable(
                "This PDF is protected with a password. Save it without one."
            ) from None
        raise Unreadable("This PDF is damaged. Save it again, or paste its text.") from None
    try:
        count = len(pdf)
        if count > max_pages:
            raise Unreadable(f"This PDF has {count} pages. At most {max_pages} are allowed.")
        pages, pictures = [], False
        for number in range(count):
            try:
                page = pdf[number]
                pages.append(_lines(page.get_textpage()))
                pictures = pictures or any(
                    True for _ in page.get_objects(filter=[raw.FPDF_PAGEOBJ_IMAGE], max_depth=2)
                )
            except pdfium.PdfiumError:
                raise Unreadable(f"Page {number + 1} of this PDF is damaged.") from None
    finally:
        pdf.close()
    if not any(line.text.strip() for lines in pages for line in lines):
        raise Unreadable(SCANNED)
    sizes: Counter[float] = Counter()
    for lines in pages:
        for line in lines:
            sizes[round(line.size, 1)] += len(line.text)
    normal = sizes.most_common(1)[0][0]
    notes = []
    empty = [str(n) for n, lines in enumerate(pages, 1) if not lines]
    if empty:
        which = f"Page {empty[0]} has" if len(empty) == 1 else f"Pages {', '.join(empty)} have"
        notes.append(f"{which} no readable text, maybe a scan. Add anything important by hand.")
    if pictures:
        notes.append("Not read: pictures. Add anything important by hand.")
    return Document("\n\n".join(_page_text(lines, normal) for lines in pages if lines), notes)
