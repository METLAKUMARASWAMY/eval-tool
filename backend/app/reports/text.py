"""Draws a report as plain text, 100 characters wide."""

import unicodedata

from app.reports.blocks import Facts, Heading, Items, Paragraph, Report, Table

WIDTH = 100
_MARK = 6


def _width(text: str) -> int:
    wide = sum(unicodedata.east_asian_width(c) in "WF" for c in text)
    return len(text) + wide - sum(unicodedata.category(c) in ("Mn", "Me", "Cf") for c in text)


def _pad(text: str, width: int, right: bool = False) -> str:
    space = " " * max(0, width - _width(text))
    return space + text if right else text + space


def wrap(text: str, width: int) -> list[str]:
    lines = []
    for paragraph in text.split("\n"):
        line = ""
        for word in paragraph.split(" "):
            joined = f"{line} {word}" if line else word
            if _width(joined) <= width:
                line = joined
                continue
            if line:
                lines.append(line)
            line = ""
            for character in word:  # A word longer than the line is cut.
                if _width(line + character) > width:
                    lines.append(line)
                    line = ""
                line += character
        lines.append(line)
    return lines


def _table(table: Table) -> list[str]:
    marks = len(table.columns) - (2 if table.text_last else 1)
    free = WIDTH - marks * (_MARK + 2)
    first = min(22, free) if table.text_last else free
    widths = [first, *[_MARK] * marks, *([free - first - 2] if table.text_last else [])]

    def row(cells: list[str]) -> list[str]:
        columns = [wrap(cell, width) for cell, width in zip(cells, widths, strict=True)]
        return [
            "  ".join(
                _pad(c[n] if n < len(c) else "", w, right=0 < i <= marks)
                for i, (c, w) in enumerate(zip(columns, widths, strict=True))
            ).rstrip()
            for n in range(max(len(c) for c in columns))
        ]

    rule = "-" * WIDTH
    lines = [*row(table.columns), rule]
    for number, cells in enumerate(table.rows):
        lines += [*([""] if number and table.text_last else []), *row(cells)]
    return [*lines, rule, *(row(table.total) if table.total else [])]


def to_text(report: Report) -> str:
    lines = [*wrap(report.title, WIDTH), "=" * WIDTH]
    for block in report.blocks:
        lines.append("")
        match block:
            case Heading():
                lines += [*wrap(block.text, WIDTH), "-" * min(WIDTH, _width(block.text))]
            case Paragraph():
                lines += wrap(block.text, WIDTH)
            case Facts():
                label = max(_width(name) for name, _ in block.rows) + 2
                for name, value in block.rows:
                    first, *rest = wrap(value, WIDTH - label)
                    lines += [_pad(name, label) + first, *(" " * label + r for r in rest)]
            case Table():
                lines += _table(block)
            case Items():
                lines += wrap(block.title, WIDTH)
                for item in block.items:
                    first, *rest = wrap(item.title, WIDTH - 4)
                    lines += [f"  - {first}", *(f"    {r}" for r in rest)]
                    lines += [f"    {r}" for text in item.lines for r in wrap(text, WIDTH - 4)]
    return "\n".join(line.rstrip() for line in lines) + "\n"
