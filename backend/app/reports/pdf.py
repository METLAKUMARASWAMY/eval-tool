"""Draws a report as an A4 PDF.

It writes plain text with fonts from a fixed folder. It knows no HTML, images or links, so text
from a project or a person can never load a file or an address. Pillow, which the library needs
only for images, is not installed.
"""

import warnings
from functools import lru_cache
from pathlib import Path

from fontTools.ttLib import TTFont  # type: ignore[import-untyped]

from app.reports.blocks import Facts, Heading, Items, Paragraph, Report, Table

with warnings.catch_warnings():
    warnings.filterwarnings("ignore", message="Pillow could not be imported")
    from fpdf import FPDF
    from fpdf.enums import MethodReturnValue

TEXT, MUTED, PRIMARY, BORDER, SUBTLE = (
    (24, 38, 58), (86, 99, 122), (29, 79, 145), (201, 208, 219), (238, 241, 245),
)  # fmt: skip
MAIN = "inter"
# Used only for characters that Inter does not have, in this order.
OTHERS = (
    "devanagari", "bengali", "tamil", "telugu", "kannada", "malayalam", "gujarati", "gurmukhi",
    "oriya", "arabic", "hebrew", "thai", "sc", "kr", "emoji",
)  # fmt: skip
MARGIN, BOTTOM = 16.0, 18.0
_MARK = 15.0


@lru_cache(maxsize=32)
def _letters(path: Path) -> frozenset[int]:
    with TTFont(path, lazy=True) as font:
        return frozenset(font.getBestCmap())


class _Pdf(FPDF):
    def __init__(self, fonts: Path, text: str) -> None:
        super().__init__(format="A4")
        # The library would replace "{nb}" with a number, also when a person typed it.
        self.alias_nb_pages(None)  # type: ignore[arg-type]
        self.set_margins(MARGIN, MARGIN)
        self.set_auto_page_break(True, BOTTOM)
        self.missing = {ord(c) for c in text if c not in "\n\u200c\u200d"}
        used = []
        for name in (MAIN, *OTHERS):
            regular, strong = fonts / f"{name}-400.ttf", fonts / f"{name}-600.ttf"
            found = self.missing & _letters(regular)
            if found or name == MAIN:
                self.missing -= found
                used.append(name)
                self.add_font(name, "", regular)
                self.add_font(name, "B", strong if strong.exists() else regular)
        self.set_fallback_fonts(used[1:], exact_match=True)
        self.set_text_shaping(True)

    def shown(self, text: str) -> str:
        """No font has every character. Show the number of a missing one, never nothing."""
        return "".join(f"[U+{ord(c):04X}]" if ord(c) in self.missing else c for c in text)

    def style(self, size: float, *, bold: bool = False, color: tuple[int, int, int] = TEXT) -> None:
        self.set_font(MAIN, "B" if bold else "", size)
        self.set_text_color(*color)

    def draw(self, width: float, height: float, line: str, *, right: bool = False) -> None:
        """One line. The library can believe that the font is still set after another font or
        page was used, and then draws wrong letters. So it has to set the font for every line."""
        self.current_font_is_set_on_page = False
        self.cell(width, height, line, align="R" if right else "L")

    def write_text(self, text: str, height: float, left: float = 0) -> None:
        for line in self.lines(text, self.epw - left, height):
            self.need(height)
            self.set_x(MARGIN + left)
            self.draw(self.epw - left, height, line)
            self.set_xy(MARGIN, self.get_y() + height)

    def lines(self, text: str, width: float, height: float) -> list[str]:
        found = self.multi_cell(
            width, height, self.shown(text), align="L", dry_run=True,
            output=MethodReturnValue.LINES,
        )  # fmt: skip
        return found if isinstance(found, list) and found else [""]

    def room(self) -> float:
        return float(self.h - BOTTOM - self.get_y())

    def need(self, height: float) -> None:
        if self.room() < height:
            self.add_page()


def _row(
    pdf: _Pdf, cells: list[str], widths: list[float], *, bold: bool = False, header: list[str]
) -> None:
    """One table row. A row that does not fit goes on, line by line, on the next page."""
    height, gap = 4.4, 1.6

    def style() -> None:
        pdf.style(9, bold=bold)

    style()
    columns = [pdf.lines(c, w - 2, height) for c, w in zip(cells, widths, strict=True)]
    total = max(len(c) for c in columns)
    if pdf.room() < min(total, 4) * height + 2 * gap:
        pdf.add_page()
        _header(pdf, header, widths)
        style()
    done = 0
    while done < total:
        fits = max(1, int((pdf.room() - 2 * gap) // height))
        part, top = min(fits, total - done), pdf.get_y() + gap
        x = MARGIN
        for index, (lines, width) in enumerate(zip(columns, widths, strict=True)):
            for n, line in enumerate(lines[done : done + part]):
                pdf.set_xy(x, top + n * height)
                pdf.draw(width - 1.5, height, line, right=index > 0 and width == _MARK)
            x += width
        done += part
        pdf.set_xy(MARGIN, top + part * height + gap)
        if done < total:
            pdf.add_page()
            _header(pdf, header, widths)
            style()
    pdf.set_draw_color(*BORDER)
    pdf.line(MARGIN, pdf.get_y(), pdf.w - MARGIN, pdf.get_y())


def _header(pdf: _Pdf, titles: list[str], widths: list[float]) -> None:
    pdf.style(8, bold=True, color=MUTED)
    columns = [pdf.lines(t, w - 2, 3.8) for t, w in zip(titles, widths, strict=True)]
    height = max(len(c) for c in columns) * 3.8 + 3
    top = pdf.get_y()
    pdf.set_fill_color(*SUBTLE)
    pdf.rect(MARGIN, top, pdf.epw, height, style="F")
    x = MARGIN
    for index, (lines, width) in enumerate(zip(columns, widths, strict=True)):
        for n, line in enumerate(lines):
            pdf.set_xy(x, top + 1.5 + n * 3.8)
            pdf.draw(width - 1.5, 3.8, line, right=index > 0 and width == _MARK)
        x += width
    pdf.set_xy(MARGIN, top + height)


def _table(pdf: _Pdf, table: Table) -> None:
    marks = len(table.columns) - (2 if table.text_last else 1)
    free = pdf.epw - marks * _MARK
    first = min(40.0, free) if table.text_last else free
    widths = [first, *[_MARK] * marks, *([free - first] if table.text_last else [])]
    pdf.need(30)
    _header(pdf, table.columns, widths)
    for row in table.rows:
        _row(pdf, row, widths, header=table.columns)
    if table.total:
        _row(pdf, table.total, widths, bold=True, header=table.columns)
    pdf.ln(3)


def _facts(pdf: _Pdf, facts: Facts) -> None:
    for name, value in facts.rows:
        pdf.need(6)
        pdf.style(9.5, color=MUTED)
        top, page = pdf.get_y(), pdf.page
        pdf.draw(38, 5.4, pdf.shown(name))
        pdf.set_xy(MARGIN, top)
        pdf.style(9.5)
        pdf.write_text(value, 5.4, left=40)
        if pdf.page == page:
            pdf.set_y(max(pdf.get_y(), top + 5.4))
    pdf.ln(2)


def _items(pdf: _Pdf, block: Items) -> None:
    pdf.need(18)
    pdf.style(10, bold=True)
    pdf.write_text(block.title, 5.2)
    for item in block.items:
        pdf.need(12)
        pdf.ln(1)
        pdf.style(9.5, color=PRIMARY)
        pdf.set_x(MARGIN + 1)
        pdf.draw(4, 5, "•")
        pdf.style(9.5, bold=True)
        pdf.write_text(item.title, 5, left=5)
        pdf.style(9.5)
        for line in item.lines:
            pdf.write_text(line, 4.8, left=5)
    pdf.ln(3)


def to_pdf(report: Report, fonts: Path) -> bytes:
    pdf = _Pdf(fonts, "".join(_strings(report)))
    pdf.set_title(report.title)
    pdf.set_creator("Hackathon Evaluation")
    if report.decided_at:
        pdf.set_creation_date(report.decided_at)
    pdf.add_page()
    pdf.style(18, bold=True)
    pdf.write_text(report.title, 8)
    pdf.set_draw_color(*PRIMARY)
    pdf.set_line_width(0.6)
    pdf.line(MARGIN, pdf.get_y() + 2, pdf.w - MARGIN, pdf.get_y() + 2)
    pdf.set_line_width(0.2)
    pdf.ln(6)
    for block in report.blocks:
        match block:
            case Heading():
                pdf.need(24)
                pdf.ln(2)
                pdf.style(12.5, bold=True, color=PRIMARY)
                pdf.write_text(block.text, 6.4)
                pdf.ln(1.5)
            case Paragraph():
                pdf.style(10, bold=block.strong)
                pdf.write_text(block.text, 5.2)
                pdf.ln(2)
            case Facts():
                _facts(pdf, block)
            case Table():
                _table(pdf, block)
            case Items():
                _items(pdf, block)
    pdf.set_auto_page_break(False)
    # Written last, because only now the number of pages is known.
    for number in range(1, pdf.pages_count + 1):
        pdf.page = number
        pdf.style(8, color=MUTED)
        pdf.set_xy(MARGIN, -12)
        pdf.draw(0, 4, f"Page {number} of {pdf.pages_count}", right=True)
    return bytes(pdf.output())


def _strings(report: Report) -> list[str]:
    """Every shown text, to choose the fonts."""
    found = [report.title]
    for block in report.blocks:
        match block:
            case Heading() | Paragraph():
                found.append(block.text)
            case Facts():
                found += [text for row in block.rows for text in row]
            case Table():
                found += [*block.columns, *(c for row in block.rows for c in row)]
                found += block.total or []
            case Items():
                found += [block.title]
                found += [t for item in block.items for t in (item.title, *item.lines)]
    return found
