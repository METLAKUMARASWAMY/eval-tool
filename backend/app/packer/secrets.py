"""Replaces likely secrets before anything is stored as text or sent to a judge."""

import math
import re
from collections import Counter

from app.packer.rules import Kind

REDACTED = "[REDACTED_SECRET]"
_PRIVATE_KEY = re.compile(
    r"-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----.*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|\Z)",
    re.S,
)
_KNOWN = re.compile(
    r"\b(?:sk-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9]{20,}|nvapi-[A-Za-z0-9_-]{20,}"
    r"|AIza[0-9A-Za-z_-]{30,}|(?:AKIA|ASIA)[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}"
    r"|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}"
    r"|hf_[A-Za-z0-9]{30,}|[sr]k_live_[A-Za-z0-9]{16,}"
    r"|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})"
)
_URL_LOGIN = re.compile(
    r"(\b[a-z][a-z0-9+.-]{1,20}://[^\s:/@'\"]{1,100}:)([^\s/@'\"]{3,200})(@)", re.I
)
_NAME = r"(?<![\w-])([\w-]{0,60}(?:api_?key|secret|token|passw(?:or)?d|private_?key)[\w-]{0,60})"
_QUOTED = re.compile(_NAME + r"(['\"]?\s{0,8}[:=]\s{0,8})(['\"])([^'\"\s]{8,})(\3)", re.I)
_BARE = re.compile(_NAME + r"([ \t]{0,8}[:=][ \t]{0,8})(?!['\"\[])([^\s'\"#,;]{8,})", re.I)
_LONG = re.compile(r"(['\"])([A-Za-z0-9+=_-]{28,200})\1")
_PLACEHOLDER = re.compile(
    r"^(?:\$\{|<|\{\{|process\.env|os\.|env\.|import\.meta)|change.?me|your.?|example|placeholder"
    r"|dummy|redacted|^(.)\1+$",
    re.I,
)
_ENV_VALUE = re.compile(r"^(\s*(?:export\s+)?[\w.-]+\s*=)[ \t]*\S.*$", re.M)


def _entropy(value: str) -> float:
    return -sum(n / len(value) * math.log2(n / len(value)) for n in Counter(value).values())


def redact(text: str, kind: Kind) -> tuple[str, list[tuple[str, int]]]:
    """Return the safe text and (type, line) for each secret. Line numbers do not move."""
    found: list[tuple[str, int]] = []

    def note(label: str, match: re.Match[str]) -> None:
        found.append((label, match.string.count("\n", 0, match.start()) + 1))

    def whole(label: str) -> "re._SubFunction":  # type: ignore[name-defined]
        def replace(match: re.Match[str]) -> str:
            note(label, match)
            return REDACTED + "\n" * match.group().count("\n")

        return replace

    def value(label: str, group: int) -> "re._SubFunction":  # type: ignore[name-defined]
        def replace(match: re.Match[str]) -> str:
            secret = match.group(group)
            if _PLACEHOLDER.search(secret):
                return match.group()
            if label == "random_text" and (
                _entropy(secret) < 4.2 or not re.search(r"\d", secret) or secret.isdigit()
            ):
                return match.group()
            note(label, match)
            start, end = match.start(group) - match.start(), match.end(group) - match.start()
            return match.group()[:start] + REDACTED + match.group()[end:]

        return replace

    text = _PRIVATE_KEY.sub(whole("private_key"), text)
    text = _KNOWN.sub(whole("api_key"), text)
    text = _URL_LOGIN.sub(value("password_in_address", 2), text)
    text = _QUOTED.sub(value("named_secret", 4), text)
    if kind != Kind.SOURCE and kind != Kind.TEST:
        # In code, an unquoted value is a call or a variable, not a secret.
        text = _BARE.sub(value("named_secret", 3), text)
    text = _LONG.sub(value("random_text", 2), text)
    return text, sorted(found, key=lambda item: item[1])


def redact_env_template(text: str) -> str:
    return _ENV_VALUE.sub(rf"\1{REDACTED}", text)
