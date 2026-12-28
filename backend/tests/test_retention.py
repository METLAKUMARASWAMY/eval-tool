"""Ninety days after publishing the ZIP files and the code are deleted, and nothing else."""

from pathlib import Path

import pytest
from sqlalchemy import text

from app.core.database import session_factory
from app.worker.retention import delete_old_code
from tests.conftest import make_zip, project, sample, scripted, uploads_folder


def files() -> set[str]:
    return {f.name for f in uploads_folder().iterdir()}


def row(db, query: str):
    found = db.execute(text(query)).one()
    db.rollback()
    return found


def age(superuser, days: float, name: str = "%") -> None:
    with superuser.begin() as raw:
        raw.execute(
            text("UPDATE hackathons SET published_at = now() - :d * interval '1 day'"
                 " WHERE published_at IS NOT NULL AND name LIKE :n"),
            {"d": days, "n": name},
        )  # fmt: skip


@pytest.fixture
def published(configure, event):
    """Two judged teams, one held pair, two uploads of one team, and starter code."""
    configure("llm_mode", "live")
    one = event()
    reply = one.admin.request(
        "PUT", f"{one.base}/starter", content=make_zip({"start.py": "x = 1"}),
        headers={"x-file-name": "start.zip"},
    )  # fmt: skip
    assert reply.status_code == 200
    one.upload("Ant", project("old"))
    newest = one.upload("Ant", scripted("ant", "A=82 B=85"))
    one.admin.post(f"{one.base}/submissions/{newest}/keep")
    one.upload("River", sample("team-river"))
    copy = one.upload("Birch", sample("team-birch-exact-duplicate"))
    one.close()
    match = one.admin.get(f"{one.base}/plagiarism").json()["matches"][0]
    for side in (match["a"], match["b"]):
        body = {
            "decision": "DISQUALIFY",
            "reason": "Both teams sent exactly the same file.",
            "match_ids": side["open_match_ids"],
        }
        path = f"{one.base}/submissions/{side['id']}/decision"
        assert one.admin.post(path, body).status_code == 200
    assert one.start().status_code == 200
    assert one.admin.post(f"{one.base}/publish", {"projects": 1}).status_code == 200
    return one, newest, copy, match["id"]


def test_only_after_ninety_days(published, superuser, db):
    before = files()
    assert len(before) == 5
    for days in (0, 89.99):
        age(superuser, days)
        assert delete_old_code(session_factory()) == 0
    assert files() == before
    assert row(db, "SELECT count(*) FROM packed_files")[0] == 4


def test_the_code_goes_and_the_results_stay(published, superuser, db):
    one, own, copy, match = published
    path = f"{one.base}/submissions/{own}"
    get = one.admin.get
    before = {p: get(p).content for p in (
        f"{path}/evaluation", f"{path}/report", f"{path}/report/pdf", f"{path}/team-report",
        f"{one.base}/results", f"{one.base}/plagiarism", f"{one.base}/problem",
    )}  # fmt: skip
    code = get(f"{path}/packed")
    assert code.status_code == 200 and "ant_1" in code.text
    assert get(f"{one.base}/plagiarism/{match}/code").json()["files_deleted_at"] is None
    age(superuser, 90.01)
    assert delete_old_code(session_factory()) == 1

    # Only the starter code of the organisers is left.
    kept = row(db, "SELECT starter_stored_name FROM hackathons")[0]
    assert files() == {kept}
    assert row(db, "SELECT count(*) FROM packed_files")[0] == 0
    assert get(f"{path}/packed").status_code == 404
    for submission in (own, copy):
        detail = one.project(submission)
        assert detail["files_deleted_at"] and detail["details"] is None
    compared = get(f"{one.base}/plagiarism/{match}/code").json()
    assert compared["files_deleted_at"] and compared["code_a"] == compared["regions"] == []
    assert get(f"{one.base}/publish").json()["files_deleted_at"]
    entry = get("/audit").json()["items"][0]
    assert entry["action"] == "PROJECT_FILES_DELETED" and entry["actor_id"] is None
    assert entry["after"] == {"projects": 4, "days_after_publishing": 90}
    assert get("/audit/verify").json()["problems"] == []
    changed = [p for p in before if get(p).content != before[p]]
    assert changed == []
    # Nothing happens a second time.
    assert delete_old_code(session_factory()) == 0


def test_a_problem_with_the_disk_is_tried_again(published, superuser, db, monkeypatch):
    age(superuser, 91)
    real, tries = Path.unlink, []

    def broken(self, missing_ok=False):
        tries.append(self)
        if len(tries) == 2:
            raise PermissionError("disk")
        real(self, missing_ok=missing_ok)

    monkeypatch.setattr(Path, "unlink", broken)
    assert delete_old_code(session_factory()) == 0
    # The database does not say that it was done, and the code is still there.
    assert row(db, "SELECT files_deleted_at FROM hackathons")[0] is None
    assert row(db, "SELECT count(*) FROM packed_files")[0] == 4
    monkeypatch.setattr(Path, "unlink", real)
    assert delete_old_code(session_factory()) == 1
    assert len(files()) == 1


def test_other_hackathons_keep_their_code(published, event, superuser, db):
    other = event("Still Open")
    other.upload("Bee", project("bee"))
    other.work()
    left = files()
    age(superuser, 400)
    # Not published, so its age does not matter.
    with superuser.begin() as raw:
        raw.execute(text("UPDATE hackathons SET closed_at = now() - interval '400 days'"))
    assert delete_old_code(session_factory()) == 1
    assert len(left - files()) == 4
    assert row(db, "SELECT count(*) FROM packed_files")[0] == 1
    assert other.admin.get(f"{other.base}/submissions").json()["total"] == 1


def test_the_database_refuses_to_delete_code_that_is_needed(event, db):
    one = event()
    one.upload("Ant", project("ant"))
    one.work()
    for change, message in (
        ("DELETE FROM packed_files", "only be deleted after publishing"),
        ("UPDATE packed_files SET text = ''", "permission denied"),
    ):
        with pytest.raises(Exception, match=message):
            db.execute(text(change))
        db.rollback()
