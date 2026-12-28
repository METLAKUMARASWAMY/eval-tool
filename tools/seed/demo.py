"""Adds one hackathon, "DEMO - sample data", with every kind of result. scripts/add-demo.sh runs it.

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
from app.schemas.projects import DecisionIn, HackathonCreate, RubricCreate, RubricIn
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


def main(files: dict[str, bytes]) -> None:
    with session_factory()() as db:
        if db.scalar(select(Hackathon.id).where(Hackathon.name == NAME)):
            sys.exit(f'"{NAME}" exists already, so nothing was added.')
        boss = made_up_person(db, "Demo organiser (sample data)", "demo-organiser@example.com")
        reviewer = made_up_person(db, "Demo reviewer (sample data)", "demo-reviewer@example.com")

        made = hackathons.create_hackathon(
            HackathonCreate(name=NAME, problem_statement=STATEMENT, confirmed=True), boss, db
        )
        hackathon = db.get_one(Hackathon, made.id)
        rubric = db.get_one(Rubric, rubrics.create_rubric(RubricCreate(), hackathon, boss, db).id)
        guide = {"low": "Little of it", "medium": "Some of it", "high": "All of it"}
        criteria = [
            {"name": n, "max_marks": m, "description": d, **guide} for n, (m, d) in CRITERIA.items()
        ]
        rubrics.save_rubric(RubricIn.model_validate({"criteria": criteria}), rubric, boss, db)
        rubrics.activate_rubric(rubric, hackathon, boss, db)
        hackathons.open_submissions(hackathon, boss, db)
        for team, name in TEAMS.items():
            upload(db, hackathon, boss, team, name.split("/")[-1], files[name])
        wait(db, hackathon, "Reading the projects.")
        hackathons.close_submissions(hackathon, boss, db)
        wait(db, hackathon, "Comparing the projects.")

        def find(team: str) -> Submission:
            return db.scalars(
                select(Submission).where(
                    Submission.hackathon_id == hackathon.id, Submission.team_name == team
                )
            ).one()

        def decide(team: str, decision: str, reason: str) -> None:
            project = find(team)
            matches = [m.id for m in open_matches(db, project.id)]
            body = DecisionIn.model_validate(
                {"decision": decision, "reason": reason, "match_ids": matches}
            )
            submissions.decide(project.id, body, hackathon, boss, db)

        decide(
            "River",
            "CLEAR",
            "Sample data: River uploaded first and could explain every part of the code.",
        )
        decide(
            "Cedar, a renamed copy",
            "DISQUALIFY",
            "Sample data: only the names differ from the project of team River.",
        )

        plan = estimate(db, hackathon, get_settings())
        evaluation.start_evaluation(EvaluationStart(projects=plan.projects), hackathon, boss, db)
        wait(db, hackathon, "The fake judges are at work.")

        def review(team: str, marks: list[float], reasons: list[str], justification: str) -> None:
            project = find(team)
            state = reviews.get_reviews(hackathon, project, db)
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
            reviews.submit_review(ReviewIn.model_validate(body), hackathon, project, reviewer, db)

        review("Still far apart", [41, 23.5, 16], ["One screen does not save.", "Two long functions.", "Similar apps exist."],
               "Sample data: judge B was closer to what the app does when I read the code.")  # fmt: skip
        review("No source code", [0, 0, 6], ["There is no code to run.", "There is no code to read.", "The text describes an idea."],
               "Sample data: the ZIP has only a text file, so only the idea can get marks.")  # fmt: skip

        with patch.object(jobs, "add", failed_step):  # The worker must not take this one.
            upload(db, hackathon, boss, LATE[0], LATE[1].split("/")[-1], files[LATE[1]], late=True)
        rows = db.scalars(
            select(Submission)
            .where(Submission.hackathon_id == hackathon.id)
            .order_by(Submission.team_name)
        ).all()
        for row in rows:
            note = "  (a step failed)" if row.team_name == LATE[0] else ""
            print(f"  {row.team_name:42} {row.status}{note}")
        similar = plagiarism.list_matches(hackathon, db).similar
        print("Similar, worth a look:", [p.similarity for p in similar])
        if {r.status for r in rows} != EXPECTED or len(similar) != 1:
            sys.exit("The sample data was added, but a kind of result is missing.")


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
