"""The parts of a report. The screen, the TXT file and the PDF file all draw the same parts."""

import re
import unicodedata
from datetime import datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, Field

from app.schemas.common import Out

_LINE_ENDS = re.compile(r"\r\n?|[\v\f\x85\u2028\u2029]")


def clean(value: str) -> str:
    """Plain text only: no control characters, and none that reverse or hide other text."""
    return "".join(
        c
        for c in _LINE_ENDS.sub("\n", value).replace("\t", "    ")
        if c in "\n\u200c\u200d"
        or (
            unicodedata.category(c) not in ("Cc", "Cf", "Cs", "Co")
            and not "\ufe00" <= c <= "\ufe0f"
        )
    )


Text = Annotated[str, AfterValidator(clean)]


class Heading(Out):
    type: Literal["heading"] = "heading"
    text: Text


class Paragraph(Out):
    type: Literal["text"] = "text"
    text: Text
    strong: bool = False


class Facts(Out):
    type: Literal["facts"] = "facts"
    rows: list[tuple[Text, Text]]


class Table(Out):
    type: Literal["table"] = "table"
    columns: list[Text]
    # The first and the last column can hold text. The columns between them are marks.
    text_last: bool
    rows: list[list[Text]]
    total: list[Text] | None = None


class Item(Out):
    title: Text
    lines: list[Text]


class Items(Out):
    type: Literal["items"] = "items"
    title: Text
    items: list[Item]


Block = Annotated[Heading | Paragraph | Facts | Table | Items, Field(discriminator="type")]


class Report(Out):
    title: Text
    blocks: list[Block]
    # When the marks were decided. The PDF gets this date, so every download is the same file.
    decided_at: datetime | None = Field(default=None, exclude=True)
