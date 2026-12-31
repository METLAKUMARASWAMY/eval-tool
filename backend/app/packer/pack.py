"""Turns one ZIP into one text file for the judges. The same ZIP always gives the same text."""

import json
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from threading import Lock

from tokenizers import Tokenizer

from app.packer import summary
from app.packer.fingerprint import Print, fingerprint
from app.packer.injection import find_injection
from app.packer.rules import ENV_TEMPLATES, Kind, classify
from app.packer.secrets import redact, redact_env_template
from app.packer.unzip import UnsafeZip, ZipLimits, list_zip, read_entries

TOKENIZERS = ("judge_a.json", "judge_b.json")
DATA_LINES = 20
MAX_TEXT_BYTES = 50 * 1_048_576
MAX_LOGGED = 2_000
_loading = Lock()


class NoSource(UnsafeZip):
    pass


@dataclass
class Packed:
    text: str
    text_sha256: str
    content_sha256: str
    tokens_a: int
    tokens_b: int
    files: list[dict[str, str | int]]
    removed: list[dict[str, str]]
    removed_total: int
    secrets: list[dict[str, object]]
    injection: list[dict[str, object]]
    summary: dict[str, object]
    flags: list[str]
    sources: dict[str, str] = field(repr=False)
    prints: dict[str, list[Print]] = field(repr=False)


@lru_cache
def _tokenizer(path: Path):  # type: ignore[no-untyped-def]
    return Tokenizer.from_file(str(path)).compile()


def token_counter(folder: Path) -> Callable[[str], tuple[int, int]]:
    # Both need 320 MB. Without the lock, people who come at the same moment each load their own.
    with _loading:
        judges = [_tokenizer(folder / name) for name in TOKENIZERS]

    def count(text: str) -> tuple[int, int]:
        # Special-token text inside a submission is counted as normal text.
        a, b = (
            len(t.encode(text, add_special_tokens=False, encode_special_tokens=True).ids)
            for t in judges
        )
        return a, b

    return count


def _decode(data: bytes) -> str | None:
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        text = data.decode("utf-16", "replace")
    elif b"\x00" in data:
        return None
    else:
        text = data.decode("utf-8-sig", "replace")
    return text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")


def _notebook(text: str) -> str:
    """Only code and markdown. Outputs can be large and can hold private data."""
    try:
        cells = json.loads(text)["cells"]
        parts = []
        for number, cell in enumerate(cells, 1):
            if cell["cell_type"] in ("code", "markdown"):
                body = cell["source"]
                body = body if isinstance(body, str) else "".join(body)
                parts.append(f"# cell {number} ({cell['cell_type']})\n{body}")
    except (ValueError, KeyError, TypeError, RecursionError):
        return ""
    return "\n\n".join(parts)


def _strip_wrapper(paths: list[str]) -> str:
    """Many ZIPs hold one outer folder. Its name must not make two equal projects look different."""
    kept = [p for p in paths if not p.lower().startswith("__macosx/") and p.lower() != ".ds_store"]
    first = kept[0].split("/")[0] + "/" if kept else ""
    return first if kept and all(p.startswith(first) for p in kept) else ""


def _section(path: str, kind: Kind, text: str) -> str:
    lines = text.split("\n")
    width = len(str(len(lines)))
    body = "\n".join(f"{number:>{width}} | {line}" for number, line in enumerate(lines, 1))
    return f"=== FILE: {path} ({kind}, {len(lines)} lines) ===\n{body}\n"


def pack(
    zip_path: Path, limits: ZipLimits, count: Callable[[str], tuple[int, int]], budget: int
) -> Packed:
    listing = list_zip(zip_path, limits)
    wrapper = _strip_wrapper([e.path for e in listing.files])
    removed = [(p.removeprefix(wrapper), reason) for p, reason in listing.skipped]
    kinds: dict[str, Kind] = {}
    wanted = []
    for entry in sorted(listing.files, key=lambda e: e.path):
        path = entry.path.removeprefix(wrapper)
        kind, reason = classify(path)
        if kind == Kind.REMOVED:
            removed.append((path, reason))
        else:
            kinds[path] = kind
            wanted.append(entry)

    texts: dict[str, str] = {}
    secrets: list[dict[str, object]] = []
    injection: list[dict[str, object]] = []
    total = 0
    for entry, data in read_entries(zip_path, wanted, limits):
        path = entry.path.removeprefix(wrapper)
        kind = kinds[path]
        text = None if data is None else _decode(data)
        if text is None:
            removed.append((path, "over_1_mb" if data is None else "binary_or_unknown_type"))
            continue
        if path.lower().endswith(".ipynb"):
            text = _notebook(text)
        elif kind == Kind.DATA:
            lines = text.split("\n")
            if len(lines) > DATA_LINES:
                rest = len(lines) - DATA_LINES
                text = "\n".join(
                    [
                        *(line[:2_000] for line in lines[:DATA_LINES]),
                        f"[{rest} more lines not shown]",
                    ]
                )
            else:
                text = "\n".join(line[:2_000] for line in lines)
        if path.lower().rsplit("/", 1)[-1] in ENV_TEMPLATES:
            text = redact_env_template(text)
        text, found = redact(text, kind)
        secrets += [{"path": path, "line": line, "type": label} for label, line in found]
        injection += [{"path": path, "line": line} for line in find_injection(text)]
        texts[path] = text.rstrip("\n")
        total += len(text)
        if total > MAX_TEXT_BYTES:
            raise UnsafeZip("This project has too much text to process (over 50 MB).")

    sources = {p: t for p, t in texts.items() if kinds[p] == Kind.SOURCE and t.strip()}
    if not sources:
        raise NoSource("This ZIP has no source code that can be marked.")

    entries = summary.entry_points(texts)
    edges = summary.links(sources)
    core = summary.core_files(set(sources), entries, edges)
    used_by = Counter(target for _, target in edges)
    stack, packages = summary.stack(texts)

    def is_readme(path: str) -> bool:
        return "/" not in path and path.lower().startswith("readme")

    def group(path: str) -> int:
        """Lower groups are more important and are trimmed later."""
        if is_readme(path) or path in entries:
            return 0
        kind = kinds[path]
        if kind == Kind.SOURCE:
            return 1 if path in core else 2
        return {Kind.MANIFEST: 3, Kind.CONFIG: 3, Kind.TEST: 4}.get(kind, 5)

    order = sorted(texts, key=lambda p: (group(p), -used_by[p], len(texts[p]), p))
    head = (
        "=== PROJECT SUMMARY ===\n"
        f"Tech stack: {', '.join(stack) or 'not detected'}\n"
        f"Packages: {', '.join(packages[:60]) or 'none listed'}\n"
        f"Entry points: {', '.join(entries[:40]) or 'none found'}\n"
        f"Links between files: {'; '.join(f'{a} uses {b}' for a, b in edges[:60]) or 'none found'}\n\n"
        f"=== FILE TREE ===\n{summary.tree(list(texts))}\n"
    )
    used_a, used_b = count(head)
    included: dict[str, str] = {}
    trimmed: list[str] = []
    must_cut = False
    must_have = [p for p in order if group(p) == 0]
    for index, path in enumerate(order):
        section = _section(path, kinds[path], texts[path])
        # A token is at least one byte, so very long files need no exact count to be refused.
        a, b = count(section) if len(section) < budget * 12 else (budget + 1, budget + 1)
        room = budget - max(used_a, used_b)
        if group(path) == 0 and max(a, b) > room // max(1, len(must_have) - index):
            # The README and entry points always stay. Shorten them if they cannot fit whole.
            share, lines = room // max(1, len(must_have) - index), texts[path].split("\n")
            low, high = 0, len(lines)
            while low < high:
                middle = (low + high + 1) // 2
                part = _section(
                    path, kinds[path], "\n".join(line[:2_000] for line in lines[:middle])
                )
                if len(part) < budget * 12 and max(count(part)) + 40 <= share:
                    low = middle
                else:
                    high = middle - 1
            section = _section(path, kinds[path], "\n".join(line[:2_000] for line in lines[:low]))
            section += f"[{len(lines) - low} more lines of this file did not fit]\n"
            a, b = count(section)
            must_cut = True
        elif max(used_a + a, used_b + b) > budget:
            trimmed = order[index:]
            break
        included[path] = section
        used_a, used_b = used_a + a, used_b + b

    removed += [(p, "trimmed_to_fit") for p in trimmed]
    removed.sort()
    text = "\n".join([head, *(included[p] for p in order if p in included)])
    flags = []
    if must_cut or any(p in core for p in trimmed):
        flags.append("TRIMMED_CORE")
    if injection:
        flags.append("INJECTION_SUSPECTED")
    content = sha256()
    for path in sorted(texts):
        content.update(f"{path}\x00{sha256(texts[path].encode()).hexdigest()}\n".encode())
    tokens_a, tokens_b = count(text)
    return Packed(
        text=text,
        text_sha256=sha256(text.encode()).hexdigest(),
        content_sha256=content.hexdigest(),
        tokens_a=tokens_a,
        tokens_b=tokens_b,
        files=[
            {
                "path": p,
                "kind": kinds[p].value,
                "lines": texts[p].count("\n") + 1,
                "core": p in core,
            }
            for p in order
            if p in included
        ][:MAX_LOGGED],
        removed=[{"path": p, "reason": reason} for p, reason in removed[:MAX_LOGGED]],
        removed_total=len(removed),
        secrets=secrets[:MAX_LOGGED],
        injection=injection[:MAX_LOGGED],
        summary={"stack": stack, "packages": packages[:60], "entry_points": entries[:40]},
        flags=flags,
        sources=sources,
        prints=fingerprint(sources),
    )
