"""A stand-in for the LLM provider. It costs nothing and sends nothing anywhere.

It answers in the same format as a real judge, with evidence that really is in the project.
The scores come from the project text, so the same project always gets the same scores.

To try a certain case, put a line like this into the README of a project:

    fake-judges: A=78,80 B=85,83

A gives 78 in round 1 and 80 in round 2, B gives 85 and then 83. Instead of a score you can write
fail or 500 (no answer), 429 (too many requests), invalid (broken JSON), cut (cut-off answer),
missing (a criterion is left out), extra (one too many), over (a mark above its maximum),
or 82weak (evidence that is wrong).
Real judges get this line as normal project text and do not know what it means.
"""

import hashlib
import json
import os
import re
import sys
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

SCRIPT = re.compile(r"fake-judges:\s*A=(\S+)\s+B=(\S+)")
SCORE = re.compile(r"(\d+(?:\.\d)?)(weak)?")
HEADER = re.compile(r"^=== FILE: (.+) \([a-z_]+, \d+ lines\) ===$")
LINE = re.compile(r"^ *(\d+) \| (.*\S.*)$")


def read_prompt(messages: list[dict[str, str]]) -> tuple[list[dict[str, str]], str, bool]:
    system, user = messages[0]["content"], messages[1]["content"]
    rubric, _, rest = user.partition("</problem_statement>\n\nRubric:\n")[2].partition(
        "\n\n<submission>\n"
    )
    return json.loads(rubric), rest, "Check every criterion again" in system


def choose(judge: str, text: str, again: bool) -> str:
    """The scripted value for this judge and round, or a score made from the text."""
    if script := SCRIPT.search(text):
        values = script[1 if judge == "A" else 2].split(",")
        return values[min(int(again), len(values) - 1)]
    seed = hashlib.sha256(text.encode()).digest()
    apart = (seed[1] % 9) * (1 if judge == "B" else 0)
    return str(64 + seed[0] % 26 + (apart // 2 if again else apart))


def find_lines(text: str) -> list[tuple[str, str, str]]:
    """Some real lines of the project: file, line number and text."""
    found, file = [], ""
    for row in text.split("\n"):
        if header := HEADER.match(row):
            file = header[1]
        elif file and (line := LINE.match(row)) and len(line[2].replace(" ", "")) > 8:
            found.append((file, line[1], line[2].strip()[:120]))
    return found or [("README.md", "1", "nothing")]


def spread(total: int, maxima: list[int]) -> list[int]:
    """Share the marks between the criteria. All numbers are tenths of a mark."""
    marks = [total * m // sum(maxima) for m in maxima]
    left = total - sum(marks)
    for index, maximum in enumerate(maxima):
        more = min(left, maximum - marks[index])
        marks[index] += more
        left -= more
    return marks


def answer(rubric: list[dict[str, str]], text: str, total: float, weak: bool) -> dict[str, Any]:
    maxima = [round(float(c["max"]) * 10) for c in rubric]
    lines, criteria = find_lines(text), []
    for index, (criterion, mark) in enumerate(
        zip(rubric, spread(round(total * 10), maxima), strict=True)
    ):

        def found(step: int, position: int = index) -> dict[str, Any]:
            file, number, quote = lines[(position * 7 + step) % len(lines)]
            return {
                "type": "found",
                "file": file,
                "lines": number,
                "quote": "this text is not in the project" if weak else quote,
            }

        name, lost = criterion["name"], maxima[index] - mark
        parts = [lost // 2, lost - lost // 2] if lost > 40 else [lost]
        deductions = [
            {
                "marks_lost": part / 10,
                "reason": f"Test answer {step + 1} for {name}",
                "cause": f"The fake judge takes marks off here to show how {name} looks.",
                "evidence": found(step + 1),
                "how_to_improve": "Nothing to do. This is not a real evaluation.",
            }
            for step, part in enumerate(parts)
            if part
        ]
        criteria.append(
            {
                "id": criterion["id"],
                "score": mark / 10,
                "max": maxima[index] / 10,
                "strengths": [{"reason": f"Test strength for {name}", "evidence": found(0)}],
                "deductions": deductions,
            }
        )
    return {
        "criteria": criteria,
        "total": total,
        "overall_feedback": "This answer comes from the fake server. It is not a real evaluation.",
        "confidence": 0.5,
    }


# About 40 MB with the largest projects, far below the limit of the container.
KEEP = 100


class FakeLlm:
    """Keeps every request, so tests can look at exactly what was sent."""

    def __init__(
        self, host: str = "127.0.0.1", port: int = 0, delay: float = 0, keep: int = 0
    ) -> None:
        # Tests read all of them. The server that runs for days keeps only the newest ones.
        self.requests: Any = deque(maxlen=keep) if keep else []
        self.headers: Any = deque(maxlen=keep) if keep else []
        self.script = ""  # Like the line in a README, but the project does not contain it.
        self.codes: list[int] = []  # Tests can put HTTP codes here. They are used up in order.
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                fake.requests.append(body)
                fake.headers.append({k.lower(): v for k, v in self.headers.items()})
                time.sleep(delay)
                code, reply = fake.reply(body)
                data = json.dumps(reply).encode()
                self.send_response(code)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.send_header("set-cookie", "chat=remember-me")  # A judge must not keep it.
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self) -> None:
                """/requests shows what was sent to the judges. Only our own network can ask."""
                data = json.dumps(list(fake.requests)).encode() if self.path == "/requests" else b""
                self.send_response(200)
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *_: object) -> None:
                pass

        self.server = ThreadingHTTPServer((host, port), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}/v1"

    def reply(self, body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        if self.codes:
            return self.codes.pop(0), {"error": "test"}
        judge = "A" if body["model"].startswith("openai/") else "B"
        rubric, text, again = read_prompt(body["messages"])
        value, finish = choose(judge, self.script or text, again), "stop"
        if value in ("fail", "500", "429"):
            return {"fail": 503}.get(value) or int(value), {"error": "test"}
        if value in ("missing", "extra", "over"):
            made = answer(rubric, text, 80, False)
            if value == "missing":
                made["criteria"].pop()
            elif value == "extra":
                made["criteria"].append({**made["criteria"][0], "id": "c99"})
            else:
                made["criteria"][0]["score"] = made["criteria"][0]["max"] + 1
            return 200, self._reply(json.dumps(made), "stop", body)
        if score := SCORE.fullmatch(value):
            content = json.dumps(answer(rubric, text, float(score[1]), bool(score[2])))
        else:
            content = '{"criteria": ['
            finish = "length" if value == "cut" else "stop"
        return 200, self._reply(content, finish, body)

    @staticmethod
    def _reply(content: str, finish: str, body: dict[str, Any]) -> dict[str, Any]:
        size = sum(len(m["content"]) for m in body["messages"])
        return {
            "choices": [{"message": {"content": content}, "finish_reason": finish}],
            "usage": {"prompt_tokens": size // 4, "completion_tokens": len(content) // 4},
        }

    def start(self) -> "FakeLlm":
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self


if __name__ == "__main__":
    server = FakeLlm("0.0.0.0", 9000, float(os.environ.get("FAKE_LLM_DELAY", "1")), KEEP)  # noqa: S104
    sys.stderr.write("fake LLM server is ready\n")
    server.server.serve_forever()
