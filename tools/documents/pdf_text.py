"""Prints the text of each page of a PDF as JSON, and can draw the pages. Only for the tests.

Usage: python pdf_text.py file.pdf [folder for pictures]
"""

import json
import struct
import sys
import zlib
from pathlib import Path

import pypdfium2


def png(bitmap: pypdfium2.PdfBitmap) -> bytes:
    raw, row = bytes(bitmap.buffer), bitmap.width * bitmap.n_channels
    lines = b"".join(
        b"\0" + raw[y * bitmap.stride : y * bitmap.stride + row] for y in range(bitmap.height)
    )
    colour = 2 if bitmap.n_channels == 3 else 6
    out = b"\x89PNG\r\n\x1a\n"
    for kind, data in (
        (b"IHDR", struct.pack(">IIBBBBB", bitmap.width, bitmap.height, 8, colour, 0, 0, 0)),
        (b"IDAT", zlib.compress(lines)), (b"IEND", b""),
    ):  # fmt: skip
        out += struct.pack(">I", len(data)) + kind + data
        out += struct.pack(">I", zlib.crc32(kind + data))
    return out


if __name__ == "__main__":
    source = Path(sys.argv[1])
    pages = []
    for number, page in enumerate(pypdfium2.PdfDocument(source), 1):
        pages.append(page.get_textpage().get_text_range())
        if len(sys.argv) > 2:
            picture = png(page.render(scale=1.3, rev_byteorder=True))
            (Path(sys.argv[2]) / f"{source.stem}-{number}.png").write_bytes(picture)
    print(json.dumps(pages))  # noqa: T201
