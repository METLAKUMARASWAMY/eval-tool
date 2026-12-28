"""A person gives the final marks. Points 2, 3 and 5 of the owner's list for Phase 4."""

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, ProgrammingError

from app.models import Role
from tests.conftest import Desk, criteria, make_zip

AGAIN = "The mentor asked for a different balance of marks."
NO_CODE = make_zip({"README.md": "# Only words"})


def code(reply) -> str:
    return reply.json()["error"]["code"]


# --- The final mark is free ------------------------------------------------------------------


@pytest.mark.parametrize("start", ["A", "B", "EMPTY"])
@pytest.mark.parametrize(
    ("place", "marks", "total"),
    [
        ("lower than both", [30.5, 20], 50.5),
        ("between them", [47, 30], 77.0),
        ("higher than both", [60, 39.5], 99.5),
        ("zero", [0, 0], 0.0),
        ("full marks", [60, 40], 100.0),
    ],
    ids=lambda v: v if isinstance(v, str) else "",
)
def test_a_reviewer_can_set_any_final_mark(desk, start, place, marks, total):
    one = desk()
    result = one.event.result(one.id)["rounds"][-1]
    a, b = (result["judges"][j]["total"] for j in ("A", "B"))
    assert (a, b) == (70.0, 85.0)
    assert {
        "lower than both": total < a, "between them": a < total < b,
        "higher than both": total > b, "zero": total == 0, "full marks": total == 100,
    }[place]  # fmt: skip
    reply = one.send(start, marks)
    assert reply.status_code == 201
    assert reply.json()["reviews"][0]["final_score"] == total
    found = one.event.project(one.id)
    assert (found["status"], found["score"]) == ("MANUALLY_FINALISED", total)
    # What the judges said is still there and has no final score of its own.
    after = one.event.result(one.id)["rounds"][-1]
    assert after == result and after["final_score"] is None


def test_the_higher_of_two_rule_applies_only_to_automatic_scores(evaluated, db):
    """The database still refuses any other automatic score, even from the app itself."""
    event, own = evaluated("A=82 B=85")
    insert = text(
        "INSERT INTO verifications (id, submission_id, rubric_id, problem_id, round, run_a, run_b, total_a,"
        " total_b, gap, outcome, reasons, final_score, superseded_at) SELECT gen_random_uuid(),"
        " submission_id, rubric_id, problem_id, round, run_a, run_b, total_a, total_b, gap, 'FINAL', '{}',"
        " :score, now() FROM verifications WHERE superseded_at IS NULL"
    )
    for wrong in (82, 83.5, 84.9, 90):
        with pytest.raises(IntegrityError, match="ck_verifications_score"):
            db.execute(insert, {"score": wrong})
        db.rollback()
    db.execute(insert, {"score": 85})
    db.commit()
    # And nobody can review a project that the judges agreed on.
    one = Desk(event, own)
    reply = one.send("A", [60, 40])
    assert (reply.status_code, code(reply)) == (409, "NOT_OPEN_FOR_REVIEW")
    assert event.project(own)["score"] == 85.0


# --- Reasons and the total -------------------------------------------------------------------


def test_every_changed_mark_needs_a_reason(desk):
    one = desk()
    first, second = one.judges["A"]
    # Nothing changed: no reason needed. Both changed: each one needs its own reason.
    for reasons in (["", ""], ["Only this one.", ""], ["", "Only this one."], ["   ", "Yes."]):
        reply = one.send("A", [first + 1, second - 1], reasons)
        assert (reply.status_code, code(reply)) == (400, "REASON_NEEDED")
        assert one.info()["reviews"] == []
    assert one.event.project(one.id)["status"] == "NEEDS_REVIEW"
    reply = one.send("A", [first + 1, second], ["More tests than the judge saw.", ""])
    assert reply.status_code == 201
    items = {i["criterion_id"]: i for i in reply.json()["reviews"][0]["items"]}
    changed, same = (items[own] for own, _ in one.criteria)
    assert (changed["start_mark"], changed["mark"]) == (first, first + 1)
    assert changed["reason"] == "More tests than the judge saw."
    assert (same["start_mark"], same["mark"], same["reason"]) == (second, second, None)


def test_the_smallest_change_needs_a_reason(desk):
    one = desk()
    first, second = one.judges["B"]
    assert code(one.send("B", [round(first - 0.1, 1), second], ["", ""])) == "REASON_NEEDED"
    assert one.send("B", [first, second], ["", ""]).status_code == 201


def test_from_an_empty_form_every_mark_needs_a_reason(desk):
    one = desk()
    # The same marks as Judge A, but the reviewer did not start from them.
    for reasons in (["", ""], ["Yes.", ""], ["", "Yes."]):
        assert code(one.send("EMPTY", one.judges["A"], reasons)) == "REASON_NEEDED"
    assert one.send("EMPTY", one.judges["A"]).status_code == 201


def test_the_server_adds_up_the_total(desk):
    one = desk()
    for name in ("final_score", "total", "score"):
        assert one.send("EMPTY", [10, 10], **{name: 99}).status_code == 422
    # 0.1 + 0.2 is exactly 0.3.
    assert one.send("EMPTY", [0.1, 0.2]).json()["reviews"][0]["final_score"] == 0.3


@pytest.mark.parametrize("mark", [-0.1, 60.1, 101, 10.55, "NaN", "Infinity", None, "ten"])
def test_a_mark_outside_the_criterion_is_refused(desk, mark):
    one = desk()
    assert one.send("EMPTY", [mark, 10]).status_code in (400, 422)
    assert one.info()["reviews"] == []


def test_each_criterion_has_exactly_one_mark(desk):
    one = desk()
    body = one.body("EMPTY", [10, 10])
    first, second = body["items"]
    other = {**first, "criterion_id": one.id}
    for items in ([first], [first, first], [first, second, second], [first, other]):
        reply = one.client.post(one.path, {**body, "items": items})
        assert (reply.status_code, code(reply)) == (400, "WRONG_CRITERIA")


@pytest.mark.parametrize("words", ["", "Too short.", "x" * 29, " " * 40, "x" * 5001])
def test_the_overall_justification_has_30_to_5000_characters(desk, words):
    assert desk().send("EMPTY", [10, 10], justification=words).status_code == 422


def test_the_database_itself_refuses_a_wrong_review(desk, db):
    """Even if the code had a mistake: a wrong total, a missing reason or a changed old mark."""
    one = desk()
    assert one.send("EMPTY", [10, 10]).status_code == 201
    copy = (
        "INSERT INTO manual_reviews (id, submission_id, rubric_id, problem_id, version, reviewer_id,"
        " started_from, final_score, justification, superseded_at, superseded_why)"
        " SELECT gen_random_uuid(), submission_id, rubric_id, problem_id, 2, reviewer_id, 'EMPTY', {score},"
        " justification, now(), 'CHANGED' FROM manual_reviews RETURNING id"
    )
    marks = text(
        "INSERT INTO manual_review_criteria (id, review_id, criterion_id, mark, start_mark, reason)"
        " SELECT gen_random_uuid(), :id, criterion_id, mark, :start, :reason"
        " FROM manual_review_criteria"
    )
    for score in (19.9, 20.1, 85):
        own = db.scalar(text(copy.format(score=score)))
        db.execute(marks, {"id": own, "start": None, "reason": "Yes."})
        with pytest.raises(IntegrityError, match="do not add up"):
            db.commit()
        db.rollback()
    for start, reason in ((None, None), (None, "  "), (9.9, None)):
        own = db.scalar(text(copy.format(score=20)))
        with pytest.raises(IntegrityError, match="ck_manual_review_criteria_reason"):
            db.execute(marks, {"id": own, "start": start, "reason": reason})
        db.rollback()
    for change in (
        "UPDATE manual_reviews SET final_score = 99",
        "UPDATE manual_reviews SET justification = repeat('x', 40)",
        "UPDATE manual_review_criteria SET mark = 1",
        "UPDATE review_reports SET content = '{}'",
        "DELETE FROM manual_reviews",
        "DELETE FROM manual_review_criteria",
        "DELETE FROM review_reports",
    ):
        with pytest.raises(ProgrammingError, match="permission denied"):
            db.execute(text(change))
        db.rollback()


# --- A changed review ------------------------------------------------------------------------


def test_a_changed_review_keeps_the_old_one(desk):
    one = desk()
    one.send("A", [50, 30], ["First thought.", "First thought too."])
    old = one.info()["reviews"][0]
    reply = one.send("B", [20, 20], justification="I found a mistake in my first review of it.")
    assert reply.status_code == 201
    new, kept = reply.json()["reviews"]
    assert (new["version"], new["final_score"], new["superseded_at"]) == (2, 40.0, None)
    assert kept["superseded_why"] == "CHANGED" and kept["superseded_at"]
    assert {**kept, "superseded_at": None, "superseded_why": None} == old
    assert one.event.project(one.id)["score"] == 40.0
    log = one.event.admin.get("/audit").json()["items"]
    changed, first = (
        next(r for r in log if r["action"] == a) for a in ("REVIEW_CHANGED", "REVIEW_SUBMITTED")
    )
    assert first["after"]["final_score"] == "80.0"
    assert changed["before"] == {"version": 1, "final_score": "80.0"}
    assert changed["after"]["final_score"] == "40.0"
    assert changed["reason"] == "I found a mistake in my first review of it."
    assert one.event.admin.get("/audit/verify").json()["intact"] is True


def test_two_reviewers_cannot_overwrite_each_other(desk):
    one = desk()
    stale = one.body("EMPTY", [10, 10])
    assert one.send("EMPTY", [50, 30]).status_code == 201
    reply = one.client.post(one.path, stale)
    assert (reply.status_code, code(reply)) == (409, "REVIEW_CHANGED")
    assert one.event.project(one.id)["score"] == 80.0


def test_a_rubric_change_withdraws_reviews_but_keeps_them(desk):
    one = desk()
    one.send("EMPTY", [50, 30])
    base, admin = one.event.base, one.event.admin
    rubric = admin.post(f"{base}/rubrics", {}).json()["id"]
    admin.put(f"{base}/rubrics/{rubric}", criteria({"Working product": 30, "Idea": 70}))
    body = {"projects": 1, "reason": AGAIN}
    assert admin.post(f"{base}/rubrics/{rubric}/activate", body).status_code == 200
    one.event.work()
    found = one.event.project(one.id)
    assert (found["status"], found["score"]) == ("NEEDS_REVIEW", None)
    review = one.info()["reviews"][0]
    assert (review["superseded_why"], review["final_score"]) == ("WITHDRAWN", 80.0)
    assert one.info()["rubric_version"] == 2
    # The next review does not reuse a version number.
    one = Desk(one.event, one.id)
    assert one.send("EMPTY", [10, 10]).json()["reviews"][0]["version"] == 2


# --- A judge that failed, or no judge at all -------------------------------------------------


def test_a_failed_judge_cannot_be_the_start(desk):
    one = desk("A=78,78 B=85,fail")
    reply = one.send("B", [50, 30])
    assert (reply.status_code, code(reply)) == (400, "NO_MARKS")
    assert one.send("A", [50, 30]).status_code == 201


def test_a_zip_that_no_judge_saw_can_be_reviewed(event):
    one = event()
    own = one.upload("Broken", NO_CODE)
    one.work()
    desk = Desk(one, own)
    assert desk.info()["blocked"] == "Submissions are not closed yet."
    assert code(desk.send("EMPTY", [0, 0])) == "NOT_OPEN_FOR_REVIEW"
    one.close()
    assert desk.info()["blocked"] is None
    assert desk.info()["reasons"] == ["UNSUPPORTED_SUBMISSION"]
    assert code(desk.send("A", [0, 0])) == "NO_MARKS"
    assert desk.send("EMPTY", [0, 0]).status_code == 201
    assert one.project(own)["score"] == 0.0
    # A new rubric takes the review back, although the evaluation never started.
    rubric = one.admin.post(f"{one.base}/rubrics", {}).json()["id"]
    one.admin.put(f"{one.base}/rubrics/{rubric}", criteria({"Idea": 100}))
    path = f"{one.base}/rubrics/{rubric}/activate"
    assert code(one.admin.post(path)) == "CONFIRM_REEVALUATION"
    assert one.admin.post(path, {"projects": 0, "reason": AGAIN}).status_code == 200
    assert (one.project(own)["status"], one.project(own)["score"]) == ("NEEDS_REVIEW", None)


# --- Who may review --------------------------------------------------------------------------


def test_only_an_assigned_reviewer_can_review(desk, as_role):
    one = desk()
    reviewer, reviewer_id = as_role(Role.REVIEWER)
    viewer, viewer_id = as_role(Role.VIEWER)
    body, member = one.body("EMPTY", [50, 30]), f"{one.event.base}/members"
    paths = [one.path, f"{one.event.base}/reviews", f"{one.event.base}/submissions/{one.id}"]
    # Not assigned: as if the hackathon did not exist.
    for client in (reviewer, viewer):
        assert client.post(one.path, body).status_code == 404
        assert [client.get(p).status_code for p in paths] == [404, 404, 404]
    for own in (reviewer_id, viewer_id):
        assert one.event.admin.put(f"{member}/{own}").status_code == 204
    # A Viewer never can, also when assigned.
    assert viewer.post(one.path, body).status_code == 403
    assert [viewer.get(p).status_code for p in paths] == [403, 403, 403]
    assert one.info()["reviews"] == []
    assert reviewer.get(paths[1]).json()["items"][0]["reasons"] == ["SCORE_GAP"]
    reply = reviewer.post(one.path, body)
    assert reply.status_code == 201
    assert reply.json()["reviews"][0]["reviewer"] == "REVIEWER person"
    done = reviewer.get(f"{paths[1]}?part=DONE").json()["items"][0]
    assert (done["final_score"], done["reviewer"]) == (80.0, "REVIEWER person")
    # Taken off the hackathon: no access from the next request on.
    assert one.event.admin.delete(f"{member}/{reviewer_id}").status_code == 204
    assert reviewer.post(one.path, body).status_code == 404


def test_a_reviewer_of_another_hackathon_cannot_use_its_address(event, as_role):
    """The project ID of one hackathon does not work inside another one."""
    first, second = event("First"), event("Second")
    own = first.upload("Team", NO_CODE)
    first.work()
    reviewer, reviewer_id = as_role(Role.REVIEWER)
    first.admin.put(f"{second.base}/members/{reviewer_id}")
    body = Desk(first, own).body("EMPTY", [1, 1])
    for base in (first.base, second.base):
        path = f"{base}/submissions/{own}"
        assert reviewer.post(f"{path}/reviews", body).status_code == 404
        assert reviewer.get(f"{path}/reviews").status_code == 404
        assert reviewer.get(f"{path}/report/pdf").status_code == 404
