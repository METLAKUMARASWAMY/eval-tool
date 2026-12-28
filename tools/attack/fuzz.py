# ruff: noqa: T201, S310, S101
"""Sends hostile values to every address and every field of the API and looks for server errors.

Only for a temporary local copy: it creates, changes and deletes things. It refuses other hosts.
Usage: E2E_EMAIL=... E2E_PASSWORD=... python tools/attack/fuzz.py http://localhost:8090
"""

import http.cookiejar
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter

BASE = sys.argv[1].rstrip("/")
if urllib.parse.urlsplit(BASE).hostname not in (
    "localhost",
    "127.0.0.1",
) or BASE.endswith(":8088"):
    sys.exit("Only for a temporary copy on this computer, never for the real one at port 8088.")

TEXTS = [
    "\x00", "a\x00b", "\ud800", "' OR '1'='1", "'; DROP TABLE users; --", "%27%20OR%201=1", "%", "_", "\\",
    "<script>alert(1)</script>", "{{7*7}}", "${7*7}", "../../etc/passwd", "\r\nSet-Cookie: a=b", "\u202eabc",
    "A" * 5_000, "", " ", "\u0000\u0001\u0002", "=1+1", "NaN", "null",
]  # fmt: skip
OTHERS = [
    0, -1, 2**31, 2**63, 2**64, 10**400, 1e308, -0.0, True, None, [], {}, ["a"], {"a": 1},
    "1", [[[[]]]], float("inf"), float("nan"),
]  # fmt: skip
ID = "00000000-0000-0000-0000-000000000001"
jar = http.cookiejar.CookieJar(
    http.cookiejar.DefaultCookiePolicy(secure_protocols=("http", "https", "ws", "wss"))
)
web = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
seen: Counter[int] = Counter()
bad: list[str] = []


def send(
    method: str,
    path: str,
    body: bytes | None = None,
    headers: dict[str, str] | None = None,
) -> int:
    csrf = next((c.value for c in jar if c.name == "csrf_token"), "") or ""
    request = urllib.request.Request(
        BASE + path,
        body,
        {"x-csrf-token": csrf, "content-type": "application/json", **(headers or {})},
        method=method,
    )
    try:
        with web.open(request, timeout=60) as reply:
            code, text = reply.status, reply.read()
    except urllib.error.HTTPError as error:
        code, text = error.code, error.read()
    seen[code] += 1
    leaks = [w for w in (b"Traceback", b"psycopg", b"sqlalchemy", b"/srv/app") if w in text]
    if code >= 500 or leaks:
        bad.append(f"{code} {method} {path[:120]} {(body or b'')[:160]!r} {leaks}")
    return code


def example(schema: dict, defs: dict, depth: int = 0) -> object:
    """A value that fits the schema, so that the other fields do not hide the hostile one."""
    if "$ref" in schema:
        return example(defs[schema["$ref"].rsplit("/", 1)[1]], defs, depth + 1)
    if "enum" in schema:
        return schema["enum"][0]
    if "const" in schema:
        return schema["const"]
    for key in ("anyOf", "oneOf", "allOf"):
        if key in schema:
            return example(schema[key][0], defs, depth + 1)
    kind = schema.get("type")
    if kind == "object" or "properties" in schema:
        return (
            {}
            if depth > 6
            else {k: example(v, defs, depth + 1) for k, v in schema.get("properties", {}).items()}
        )
    if kind == "array":
        return [example(schema.get("items", {}), defs, depth + 1)] * max(
            1, schema.get("minItems", 1)
        )
    if kind in ("integer", "number"):
        return schema.get("minimum", 1)
    if kind == "boolean":
        return True
    if schema.get("format") == "uuid":
        return ID
    if schema.get("format") == "email":
        return "fuzz@example.com"
    return "Long enough text for a reason"


def places(value: object, path: tuple = ()) -> list[tuple]:
    found = [path] if path else []
    if isinstance(value, dict):
        for key, inner in value.items():
            found += places(inner, (*path, key))
    if isinstance(value, list):
        for index, inner in enumerate(value):
            found += places(inner, (*path, index))
    return found


def changed(value: object, path: tuple, new: object) -> object:
    if not path:
        return new
    copy = json.loads(json.dumps(value))
    at = copy
    for key in path[:-1]:
        at = at[key]
    at[path[-1]] = new
    return copy


def dump(value: object) -> bytes:
    return json.dumps(value).encode("utf-8", "surrogatepass")


def main() -> int:
    login = {"email": os.environ["E2E_EMAIL"], "password": os.environ["E2E_PASSWORD"]}
    assert send("POST", "/api/v1/auth/login", dump(login)) == 200, "sign-in"
    with web.open(BASE + "/api/v1/openapi.json") as reply:
        api = json.load(reply)
    with web.open(BASE + "/api/v1/hackathons") as reply:
        hackathons = json.load(reply)["items"]
    real = {"hackathon_id": hackathons[0]["id"]} if hackathons else {}
    if real:
        with web.open(f"{BASE}/api/v1/hackathons/{real['hackathon_id']}/submissions") as reply:
            items = json.load(reply)["items"]
        real |= {"submission_id": items[0]["id"]} if items else {}
    defs, skipped = api.get("components", {}).get("schemas", {}), 0
    for path, methods in api["paths"].items():
        for method, spec in methods.items():
            if path.endswith(("/auth/logout", "/auth/login", "/auth/password", "/auth/refresh")):
                skipped += 1
                if path.endswith("/logout"):
                    continue
            method = method.upper()
            parts = {p["name"]: p for p in spec.get("parameters", []) if p["in"] == "path"}
            queries = [p["name"] for p in spec.get("parameters", []) if p["in"] == "query"]
            good = {
                n: str(real.get(n, ID if "uuid" in str(p["schema"]) else "1"))
                for n, p in parts.items()
            }
            content = spec.get("requestBody", {}).get("content", {}).get("application/json")
            fits = example(content["schema"], defs) if content else None
            address = path.format(**good)
            for name in parts:
                for text in [*TEXTS, "1" * 40, "-1", str(2**63), ID + "'", ID.upper()]:
                    value = urllib.parse.quote(text.encode("utf-8", "surrogatepass"), safe="")
                    if text:
                        send(
                            method,
                            path.format(**{**good, name: value}),
                            dump(fits) if content else None,
                        )
            for name in queries:
                for text in [
                    *TEXTS,
                    "-1",
                    "0",
                    "1e9",
                    str(2**63),
                    str(10**30),
                    "inf",
                    "nan",
                ]:
                    value = urllib.parse.quote(text.encode("utf-8", "surrogatepass"))
                    send(method, f"{address}?{name}={value}")
            if content:
                for raw in (
                    b"",
                    b"{",
                    b"[]",
                    b"null",
                    b'{"a":' * 5_000,
                    b"[" * 200_000,
                    b"\xff\xfe",
                    b'{"a":1,"a":2}',
                ):
                    send(method, address, raw)
                for place in places(fits):
                    for value in [*TEXTS, *OTHERS]:
                        if isinstance(value, int) and value > 10**300:
                            body = dump(changed(fits, place, "BIG")).replace(b'"BIG"', b"9" * 400)
                        else:
                            body = dump(changed(fits, place, value))
                        send(method, address, body)
                if isinstance(fits, dict):
                    for extra in (
                        "role",
                        "id",
                        "is_admin",
                        "status",
                        "created_by",
                        "__proto__",
                    ):
                        send(method, address, dump({**fits, extra: "ADMIN"}))
            elif method in ("POST", "PUT"):
                for text in TEXTS:
                    value = urllib.parse.quote(text.encode("utf-8", "surrogatepass"))
                    for header in ("x-team-name", "x-file-name"):
                        names = {
                            "x-team-name": "Fuzz",
                            "x-file-name": "f.zip",
                            header: value,
                        }
                        send(
                            method,
                            address,
                            b"PK\x05\x06" + bytes(18),
                            names | {"content-type": "application/octet-stream"},
                        )
    for name in (
        "x-request-id",
        "x-forwarded-for",
        "x-real-ip",
        "content-length",
        "cookie",
        "accept-language",
        "range",
    ):
        for text in ("a" * 4_000, "'\"<>", "-1", "1, 2, 3", "bytes=0-1,2-3"):
            if name != "content-length":
                send("GET", "/api/v1/auth/me", None, {name: text})
    print(f"{sum(seen.values())} requests:", dict(sorted(seen.items())))
    for line in sorted(set(bad))[:60]:
        print("BAD ", line)
    print(f"{len(set(bad))} server errors or leaks")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
