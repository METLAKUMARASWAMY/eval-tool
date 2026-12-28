"""Reads everything an Admin sees through the API and prints one hash for each address.

scripts/test-production.sh compares the result before a backup and after the restore.
Usage: E2E_EMAIL=... E2E_PASSWORD=... python tools/seed/snapshot.py https://localhost:8444
"""

import hashlib
import http.cookiejar
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = sys.argv[1]
if urllib.parse.urlsplit(BASE).hostname != "localhost":
    sys.exit("Only for a temporary copy on this computer.")
own = ssl.create_default_context()
own.check_hostname, own.verify_mode = False, ssl.CERT_NONE  # The test makes its own certificate.
web = urllib.request.build_opener(
    urllib.request.HTTPSHandler(context=own),
    urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
)


def get(path: str, body: bytes | None = None) -> tuple[int, bytes]:
    request = urllib.request.Request(  # noqa: S310
        f"{BASE}/api/v1{path}", body, {"content-type": "application/json"}
    )
    try:
        with web.open(request, timeout=60) as reply:
            return reply.status, reply.read()
    except urllib.error.HTTPError as error:
        # Not every project has code or a report. The answer must be the same after the restore.
        return error.code, json.dumps(json.load(error)["error"]["code"]).encode()


def show(path: str) -> bytes:
    code, data = get(path)
    print(code, hashlib.sha256(data).hexdigest()[:16], len(data), path)
    return data


login = {"email": os.environ["E2E_EMAIL"], "password": os.environ["E2E_PASSWORD"]}
if get("/auth/login", json.dumps(login).encode())[0] != 200:
    sys.exit("The sign-in did not work.")
show("/users")
# Signing in here adds entries, so only the result of the check is the same.
check = json.loads(get("/audit/verify")[1])
print("audit log:", {name: check[name] for name in ("intact", "problems")})
for hackathon in json.loads(show("/hackathons?page_size=100"))["items"]:
    base = f"/hackathons/{hackathon['id']}"
    for part in ("", "/rubrics", "/plagiarism", "/publish", "/reviews", "/starter"):
        show(base + part)
    for one in json.loads(show(f"{base}/submissions?page_size=100"))["items"]:
        project = f"{base}/submissions/{one['id']}"
        for part in ("", "/reviews", "/packed", "/report", "/report/txt", "/report/pdf"):
            show(project + part)
