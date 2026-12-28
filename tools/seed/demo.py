"""Adds two hackathons with different rubrics. scripts/add-demo.sh runs it.

"DEMO - sample data" has every kind of result. "DEMO 2 - another rubric" shows the four ways a
project can go and a change of the rubric after the start. One that exists already stays as it is.

It uses the functions of the app for every step, so the worker, the checks and the audit log are real.
The organiser and the reviewer are made-up people. Their accounts are disabled and have no password,
so nobody can sign in with them. Existing accounts and hackathons are only read, never changed.
"""

import asyncio
import io
import sys
import tarfile
import time
from unittest.mock import patch

from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.requests import Request

from app.api import evaluation, hackathons, plagiarism, reviews, rubrics, submissions
from app.api.deps import Identity
from app.core.config import get_core_settings, get_settings
from app.core.database import session_factory
from app.models import Hackathon, Job, Role, Rubric, Submission, User
from app.schemas.projects import (
    DecisionIn,
    HackathonCreate,
    RubricActivate,
    RubricCreate,
    RubricIn,
)
from app.schemas.results import EvaluationStart
from app.schemas.reviews import ReviewIn
from app.services import jobs
from app.services.audit import Actor
from app.services.evaluation import estimate
from app.services.gate import open_matches

NAME = "DEMO - sample data"
STATEMENT = """# Sample data

Everything in this hackathon is made up. The scores come from the fake judges, not from real ones.

Build something that helps people in your city."""
CRITERIA = {
    "Working product": (50, "It runs from start to finish"),
    "Code quality": (30, "Clear, tested and easy to change"),
    "Idea": (20, "New and useful for people in the city"),
}
TEAMS = {
    "Maple, a normal project": "team-maple.zip",
    "Close scores": "phase3/result-1-close-scores.zip",
    "Second round": "phase3/result-2-second-round.zip",
    "Still far apart": "phase3/result-3-still-far-apart.zip",
    "One judge without an answer": "phase3/result-4-no-answer.zip",
    "Wrong evidence": "phase3/result-5-wrong-evidence.zip",
    "Text that tries to influence the judges": "phase3/result-6-injection.zip",
    "No source code": "phase4/no-source-code.zip",
    "A little similar 1": "phase3/library-original.zip",
    "A little similar 2": "phase3/partly-copied-40.zip",
    "River": "team-river.zip",
    "Cedar, a renamed copy": "team-cedar-renamed-copy.zip",
    "Birch, the same file": "team-birch-exact-duplicate.zip",
}
LATE = ("Late and failed", "problem/team-north.zip")
EXPECTED = {
    "AUTO_FINALISED", "MANUALLY_FINALISED", "NEEDS_REVIEW", "ON_HOLD", "DISQUALIFIED", "UPLOADED",
}  # fmt: skip
NAME_2 = "DEMO 2 - another rubric"
STATEMENT_2 = """# Sample data

Everything in this hackathon is made up. The scores come from the fake judges, not from real ones.

Build a tool that saves a small shop one hour of work every day."""
CRITERIA_2 = {
    "Solves the problem": (25, "It really saves time in a small shop"),
    "Works without errors": (25, "It runs, and mistakes are handled"),
    "Easy to use": (15, "Somebody without training can use it"),
    "Tests": (15, "The important parts are tested"),
    "Documentation": (10, "Others can install and change it"),
    "New idea": (10, "Different from what exists"),
}
# What the organisers change after the start.
CHANGED = {"Solves the problem": 30, "New idea": 5}
WHY = "Sample data: the sponsor asked for more weight on solving the problem."
TEAMS_2 = {
    "Agreed in round 1": "phase3/result-1-close-scores.zip",
    "Agreed in round 2": "phase3/result-2-second-round.zip",
    "Decided by a person": "phase3/result-3-still-far-apart.zip",
    "On hold, first team": "phase3/library-original.zip",
    "On hold, second team": "phase3/partly-copied-70.zip",
}
NO_PASSWORD = "!"  # noqa: S105  # Not a hash, so no password can ever match.


def made_up_person(db: Session, name: str, email: str) -> Identity:
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(
            name=name, email=email, role=Role.REVIEWER, is_active=False, password_hash=NO_PASSWORD
        )
        db.add(user)
        db.commit()
    if user.is_active or user.password_hash != NO_PASSWORD:
        sys.exit(f"{email} is a real account here, so nothing was added.")
    return Identity(user, user.id, Actor(user.id))


def upload(
    db: Session,
    hackathon: Hackathon,
    who: Identity,
    team: str,
    name: str,
    data: bytes,
    late: bool = False,
) -> None:
    async def receive() -> dict[str, object]:
        return {"type": "http.request", "body": data, "more_body": False}

    headers = {
        "x-team-name": team.replace(" ", "%20").replace(",", "%2C"),
        "x-file-name": name,
        "content-length": str(len(data)),
    }
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/",
        "query_string": b"",
        "headers": [(k.encode(), v.encode()) for k, v in headers.items()],
    }
    asyncio.run(submissions.upload_submission(Request(scope, receive), hackathon, who, db, late))


def wait(db: Session, hackathon: Hackathon, what: str) -> None:
    print(what, flush=True)
    for _ in range(600):
        db.rollback()
        states = db.scalars(select(Job.state).where(Job.hackathon_id == hackathon.id)).all()
        if "FAILED" in states:
            sys.exit(f"A step failed while {what.lower()} Look at the Queue page.")
        if not {"QUEUED", "RUNNING"} & set(states):
            return
        time.sleep(0.5)
    sys.exit("The worker did not finish in five minutes. Is it running?")


def failed_step(db: Session, kind: str, hackathon_id: object, submission_id: object) -> None:
    db.add(Job(hackathon_id=hackathon_id, submission_id=submission_id, kind=kind, state="FAILED", attempts=3,
               error="Made up for the sample data. Choose Try again and it works."))  # fmt: skip


def rubric_body(criteria: dict[str, tuple[int, str]]) -> RubricIn:
    guide = {"low": "Little of it", "medium": "Some of it", "high": "All of it"}
    items = [
        {"name": n, "max_marks": m, "description": d, **guide} for n, (m, d) in criteria.items()
    ]
    return RubricIn.model_validate({"criteria": items})


class Demo:
    """One hackathon that an organiser runs with the functions of the app."""

    def __init__(
        self, db: Session, boss: Identity, reviewer: Identity, name: str, statement: str
    ) -> None:
        self.db, self.boss, self.reviewer = db, boss, reviewer
        made = hackathons.create_hackathon(
            HackathonCreate(name=name, problem_statement=statement, confirmed=True), boss, db
        )
        self.hackathon = db.get_one(Hackathon, made.id)

    def new_rubric(
        self, criteria: dict[str, tuple[int, str]], confirm: RubricActivate | None = None
    ) -> None:
        db, boss = self.db, self.boss
        made = rubrics.create_rubric(RubricCreate(), self.hackathon, boss, db)
        rubric = db.get_one(Rubric, made.id)
        rubrics.save_rubric(rubric_body(criteria), rubric, boss, db)
        rubrics.activate_rubric(rubric, self.hackathon, boss, db, confirm)

    def take_part(self, teams: dict[str, str], files: dict[str, bytes]) -> None:
        hackathons.open_submissions(self.hackathon, self.boss, self.db)
        for team, name in teams.items():
            upload(self.db, self.hackathon, self.boss, team, name.split("/")[-1], files[name])
        wait(self.db, self.hackathon, "Reading the projects.")
        hackathons.close_submissions(self.hackathon, self.boss, self.db)
        wait(self.db, self.hackathon, "Comparing the projects.")

    def find(self, team: str) -> Submission:
        return self.db.scalars(
            select(Submission).where(
                Submission.hackathon_id == self.hackathon.id, Submission.team_name == team
            )
        ).one()

    def decide(self, team: str, decision: str, reason: str) -> None:
        project = self.find(team)
        matches = [m.id for m in open_matches(self.db, project.id)]
        body = DecisionIn.model_validate(
            {"decision": decision, "reason": reason, "match_ids": matches}
        )
        submissions.decide(project.id, body, self.hackathon, self.boss, self.db)

    def evaluate(self) -> None:
        plan = estimate(self.db, self.hackathon, get_settings())
        start = EvaluationStart(projects=plan.projects)
        evaluation.start_evaluation(start, self.hackathon, self.boss, self.db)
        wait(self.db, self.hackathon, "The fake judges are at work.")

    def review(self, team: str, marks: list[float], reasons: list[str], justification: str) -> None:
        project = self.find(team)
        state = reviews.get_reviews(self.hackathon, project, self.db)
        items = [
            {"criterion_id": c.id, "mark": m, "reason": r}
            for c, m, r in zip(state.criteria, marks, reasons, strict=True)
        ]
        body = {
            "started_from": "EMPTY",
            "rubric_version": state.rubric_version,
            "items": items,
            "justification": justification,
        }
        reviews.submit_review(
            ReviewIn.model_validate(body), self.hackathon, project, self.reviewer, self.db
        )

    def show(self, expected: set[str], similar: int) -> None:
        rows = self.db.scalars(
            select(Submission)
            .where(Submission.hackathon_id == self.hackathon.id)
            .order_by(Submission.team_name)
        ).all()
        print(self.hackathon.name)
        for row in rows:
            note = "  (a step failed)" if row.team_name == LATE[0] else ""
            print(f"  {row.team_name:42} {row.status}{note}")
        found = plagiarism.list_matches(self.hackathon, self.db).similar
        print("  Similar, worth a look:", [p.similarity for p in found])
        if {r.status for r in rows} != expected or len(found) != similar:
            sys.exit("The sample data was added, but a kind of result is missing.")


def every_result(demo: Demo, files: dict[str, bytes]) -> None:
    demo.new_rubric(CRITERIA)
    demo.take_part(TEAMS, files)
    demo.decide(
        "River",
        "CLEAR",
        "Sample data: River uploaded first and could explain every part of the code.",
    )
    demo.decide(
        "Cedar, a renamed copy",
        "DISQUALIFY",
        "Sample data: only the names differ from the project of team River.",
    )
    demo.evaluate()
    demo.review(
        "Still far apart",
        [41, 23.5, 16],
        ["One screen does not save.", "Two long functions.", "Similar apps exist."],
        "Sample data: judge B was closer to what the app does when I read the code.",
    )
    demo.review(
        "No source code",
        [0, 0, 6],
        ["There is no code to run.", "There is no code to read.", "The text describes an idea."],
        "Sample data: the ZIP has only a text file, so only the idea can get marks.",
    )
    with patch.object(jobs, "add", failed_step):  # The worker must not take this one.
        upload(
            demo.db,
            demo.hackathon,
            demo.boss,
            LATE[0],
            LATE[1].split("/")[-1],
            files[LATE[1]],
            late=True,
        )
    demo.show(EXPECTED, similar=1)


def another_rubric(demo: Demo, files: dict[str, bytes]) -> None:
    demo.new_rubric(CRITERIA_2)
    demo.take_part(TEAMS_2, files)
    demo.evaluate()
    # The two teams on hold are not evaluated, neither before nor after the change.
    changed = {n: (CHANGED.get(n, m), d) for n, (m, d) in CRITERIA_2.items()}
    demo.new_rubric(changed, RubricActivate(projects=3, reason=WHY))
    wait(demo.db, demo.hackathon, "The rubric changed. The fake judges mark every project again.")
    demo.review(
        "Decided by a person",
        [24, 20, 12, 9.5, 8, 4],
        [
            "The orders work.",
            "An empty name stops it.",
            "Clear screens.",
            "Only the prices are tested.",
            "The start is explained.",
            "Similar tools exist.",
        ],
        "Sample data: I read the code step by step, and judge A was too strict.",
    )
    demo.show({"AUTO_FINALISED", "MANUALLY_FINALISED", "ON_HOLD"}, similar=0)


def main(files: dict[str, bytes]) -> None:
    with session_factory()() as db:
        added = 0
        for name, statement, play in (
            (NAME, STATEMENT, every_result),
            (NAME_2, STATEMENT_2, another_rubric),
        ):
            if db.scalar(select(Hackathon.id).where(Hackathon.name == name)):
                print(f'"{name}" exists already and stays as it is.')
                continue
            boss = made_up_person(db, "Demo organiser (sample data)", "demo-organiser@example.com")
            reviewer = made_up_person(
                db, "Demo reviewer (sample data)", "demo-reviewer@example.com"
            )
            play(Demo(db, boss, reviewer, name, statement), files)
            added += 1
        if not added:
            sys.exit("Nothing was added.")


if __name__ == "__main__":
    if get_core_settings().is_production:
        sys.exit("This makes made-up data, so it does not run in production.")
    if get_settings().llm_mode != "fake":
        sys.exit("Sample data is only made with the fake judges, so nothing was added.")
    with tarfile.open(fileobj=io.BytesIO(sys.stdin.buffer.read())) as archive:
        content = {
            m.name: file.read() for m in archive.getmembers() if (file := archive.extractfile(m))
        }
    main(content)
