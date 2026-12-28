"""Makes small PDF and Word files with plain Python, for the samples and the tests."""

import io
import zipfile
from xml.sax.saxutils import escape

WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
_TYPES = (
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package'
    '/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default '
    'Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Override PartName="/word/document.xml" ContentType="{main}"/></Types>'
)
PLAIN = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
MACROS = "application/vnd.ms-word.document.macroEnabled.main+xml"
_RELS = (
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org'
    '/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/'
    'officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
)
_STYLES = (
    f'<w:styles xmlns:w="{WORD}"><w:style w:type="paragraph" w:styleId="berschrift1"><w:name '
    'w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="H2"><w:name '
    'w:val="heading 2"/></w:style></w:styles>'
)
_NUMBERS = (
    f'<w:numbering xmlns:w="{WORD}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt '
    'w:val="bullet"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0">'
    '<w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId '
    'w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>'
)


def archive(files: dict[str, bytes | str]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
        for name, data in files.items():
            info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            info.compress_type, info.external_attr = zipfile.ZIP_DEFLATED, 0o644 << 16
            target.writestr(info, data)
    return out.getvalue()


def _p(text: str, extra: str = "") -> str:
    return f'<w:p>{extra}<w:r><w:t xml:space="preserve">{escape(text)}</w:t></w:r></w:p>'


def docx(
    blocks: list[tuple], extra: dict[str, bytes | str] | None = None, *,
    main: str = PLAIN, body: str | None = None,
) -> bytes:  # fmt: skip
    """Blocks: ("h1", text), ("h2", text), ("p", text), ("-", text), ("1", text), ("table", rows)."""
    parts = []
    for kind, value in blocks:
        if kind == "table":
            rows = "".join(
                "<w:tr>" + "".join(f"<w:tc>{_p(c)}</w:tc>" for c in row) + "</w:tr>"
                for row in value
            )
            parts.append(f"<w:tbl>{rows}</w:tbl>")
        elif kind in ("-", "1"):
            number = "1" if kind == "-" else "2"
            style = (
                f'<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="{number}"/></w:numPr></w:pPr>'
            )
            parts.append(_p(value, style))
        else:
            style = {"h1": "berschrift1", "h2": "H2"}.get(kind)
            parts.append(_p(value, f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""))
    document = body or (
        f'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="{WORD}"><w:body>'
        + "".join(parts)
        + "</w:body></w:document>"
    )
    files = {
        "[Content_Types].xml": _TYPES.format(main=main), "_rels/.rels": _RELS,
        "word/document.xml": document, "word/styles.xml": _STYLES, "word/numbering.xml": _NUMBERS,
    }  # fmt: skip
    return archive({**files, **(extra or {})})


def pdf(pages: list[list[tuple]], script: str = "") -> bytes:
    """Each page is a list of (x, y from the top, size, text). ("picture",) draws a grey image."""
    objects: list[bytes] = [b"", b""]

    def add(data: bytes) -> int:
        objects.append(data)
        return len(objects)

    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    image = add(
        b"<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray "
        b"/BitsPerComponent 8 /Length 1 >>\nstream\n\x99\nendstream"
    )
    kids = []
    for page in pages:
        content = b""
        for item in page:
            if item[0] == "picture":
                content += b"q 400 0 0 500 90 150 cm /I Do Q\n"
                continue
            x, y, size, text = item
            raw = text.encode("cp1252", "replace")
            for char in (b"\\", b"(", b")"):
                raw = raw.replace(char, b"\\" + char)
            content += b"BT /F %d Tf %d %d Td (%s) Tj ET\n" % (size, x, 842 - y, raw)
        stream = add(b"<< /Length %d >>\nstream\n%s\nendstream" % (len(content), content))
        kids.append(
            add(
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents %d 0 R /Resources "
                b"<< /Font << /F %d 0 R >> /XObject << /I %d 0 R >> >> >>" % (stream, font, image)
            )
        )
    action = b""
    if script:
        number = add(b"<< /S /JavaScript /JS (%s) >>" % script.encode())
        action = b" /OpenAction %d 0 R" % number
    objects[0] = b"<< /Type /Catalog /Pages 2 0 R%s >>" % action
    refs = b" ".join(b"%d 0 R" % k for k in kids)
    objects[1] = b"<< /Type /Pages /Kids [%s] /Count %d >>" % (refs, len(kids))
    out, places = b"%PDF-1.4\n", []
    for number, data in enumerate(objects, 1):
        places.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, data)
    start = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % place for place in places)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1, start,
    )  # fmt: skip
    return out


def lines(texts: list[str], top: int = 80, size: int = 11) -> list[tuple]:
    """Text lines under each other. "# " starts a large heading."""
    page, y = [], top
    for text in texts:
        heading = text.startswith("# ")
        if text:
            page.append((60, y, 18 if heading else size, text.removeprefix("# ")))
        y += 30 if heading else 18
    return page
