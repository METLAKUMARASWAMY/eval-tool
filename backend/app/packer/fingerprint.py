"""Winnowing fingerprints (5-token chunks, window of 4) that survive renamed variables.

Names that a project defines itself become a placeholder, so renaming does not hide a copy.
Names of outside library calls stay. Without them, unrelated projects look half alike.
"""

import re
from collections.abc import Iterable
from hashlib import blake2b
from posixpath import splitext

CHUNK, WINDOW = 5, 4
Print = tuple[int, int, int]  # hash, first line, last line

_KEYWORDS = frozenset(
    [
        "def",
        "class",
        "return",
        "if",
        "elif",
        "else",
        "for",
        "while",
        "in",
        "import",
        "from",
        "as",
        "try",
        "except",
        "finally",
        "with",
        "yield",
        "async",
        "await",
        "pass",
        "break",
        "continue",
        "raise",
        "lambda",
        "and",
        "or",
        "not",
        "is",
        "none",
        "null",
        "undefined",
        "true",
        "false",
        "function",
        "const",
        "let",
        "var",
        "export",
        "default",
        "switch",
        "case",
        "new",
        "this",
        "self",
        "super",
        "public",
        "private",
        "protected",
        "static",
        "final",
        "void",
        "int",
        "float",
        "double",
        "long",
        "char",
        "string",
        "str",
        "boolean",
        "bool",
        "interface",
        "extends",
        "implements",
        "throws",
        "throw",
        "catch",
        "struct",
        "enum",
        "impl",
        "fn",
        "func",
        "pub",
        "use",
        "mut",
        "match",
        "type",
        "package",
        "go",
        "defer",
        "select",
        "print",
        "len",
        "range",
        "do",
        "end",
        "then",
        "unless",
        "begin",
        "typeof",
        "instanceof",
        "delete",
        "using",
        "namespace",
    ]
)
_HASH_COMMENTS = {".py", ".ipynb", ".rb", ".sh", ".bash", ".r", ".ex", ".exs"}
# Tags, properties and class names are the content here, so nothing is replaced.
_MARKUP = {".html", ".css", ".scss", ".sass", ".less"}

_STRING = (
    r"(?P<s>'''.*?'''|\"\"\".*?\"\"\"|'(?:\\.|[^'\\\n])*'|\"(?:\\.|[^\"\\\n])*\"|`(?:\\.|[^`\\])*`)"
)
_REST = r"|(?P<i>[^\W\d]\w*)|(?P<n>\d[\w.]*)|(?P<o>[=!<>]=|=>|->|&&|\|\||\S)"
_HASH = re.compile(_STRING + r"|(?P<c>\#[^\n]*)" + _REST, re.S)
_SLASH = re.compile(_STRING + r"|(?P<c>/\*.*?\*/|//[^\n]*|<!--.*?-->)" + _REST, re.S)
_DEFINED = re.compile(
    r"\b(?:def|class|function|func|fn|interface|struct|enum|const|let|var)\s+([^\W\d]\w*)"
    r"|\.([^\W\d]\w*)\s*=(?!=)"
    r"|^\s*(?:async\s+|static\s+|public\s+|private\s+)*([^\W\d]\w*)\s*\([^()\n]*\)\s*\{",
    re.M,
)


def defined_names(sources: Iterable[str]) -> set[str]:
    return {
        name.lower()
        for text in sources
        for m in _DEFINED.finditer(text)
        for name in m.groups()
        if name
    }


def tokens(path: str, text: str, own: set[str]) -> list[tuple[str, int]]:
    ext = splitext(path.lower())[1]
    markup = ext in _MARKUP
    result: list[tuple[str, int]] = []
    line, position, previous = 1, 0, ""
    for match in (_HASH if ext in _HASH_COMMENTS else _SLASH).finditer(text):
        line += text.count("\n", position, match.start())
        position = match.start()
        if match["c"]:
            continue
        if match["i"]:
            name = match["i"].lower()
            outside = previous == "." and name not in own
            token = name if markup or outside or name in _KEYWORDS else "V"
        elif markup:
            token = match.group()
        else:
            token = "L" if match["s"] or match["n"] else match.group()
        result.append((token, line))
        previous = match.group()
    return result


def _hash(chunk: list[tuple[str, int]]) -> int:
    data = "\x00".join(token for token, _ in chunk).encode("utf-8", "replace")
    return int.from_bytes(blake2b(data, digest_size=8).digest(), "big", signed=True)


def winnow(items: list[tuple[str, int]]) -> list[Print]:
    chunks = [items[i : i + CHUNK] for i in range(len(items) - CHUNK + 1)]
    hashes = [_hash(chunk) for chunk in chunks]
    picked: list[int] = []
    for start in range(max(1, len(hashes) - WINDOW + 1) if hashes else 0):
        window = range(start, min(start + WINDOW, len(hashes)))
        best = min(window, key=lambda i: (hashes[i], -i))
        if not picked or picked[-1] != best:
            picked.append(best)
    return [(hashes[i], chunks[i][0][1], chunks[i][-1][1]) for i in picked]


def fingerprint(sources: dict[str, str]) -> dict[str, list[Print]]:
    own = defined_names(sources.values())
    return {path: winnow(tokens(path, text, own)) for path, text in sorted(sources.items())}
