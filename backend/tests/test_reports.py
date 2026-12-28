"""TXT and PDF reports. Point 4 of the owner's list for Phase 4.

The checks read the finished files, as a person would, and compare them with each other and with
the saved marks. They do not look at the code that made them.
"""

import re
import socket
import time
from collections import Counter
from decimal import Decimal
from itertools import pairwise
from pathlib import Path

import pypdfium2
import pytest

from app.core.config import get_core_settings
from app.models import Role
from app.reports.blocks import Facts, Heading, Item, Items, Paragraph, Report, Table
from app.reports.build import REASON_TEXT
from app.reports.pdf import to_pdf
from app.reports.text import to_text
from tests.conftest import WHY, criteria, make_zip

REASONS = ["The payment runs, I tried it twice.", "Two files have no names that help."]
LAST = {"Final marks and changes": "Why marks were lost", "Your marks": "How to improve"}


def fonts() -> Path:
    return get_core_settings().font_dir


def pages(data: bytes) -> list[str]:
    return [p.get_textpage().get_text_range() for p in pypdfium2.PdfDocument(data)]


def words(text: str) -> Counter[str]:
    """Every word, without the lines, list marks and page numbers that only one format has."""
    text = re.sub(r"Page \d+ of \d+", "", text)
    return Counter(w for w in text.split() if not re.fullmatch(r"-{1,2}|[-=]{3,}|•", w))


def txt_table(text: str, title: str) -> list[list[str]]:
    """The marks table, read from its columns. The last column can go over several lines."""
    part = text.split(title)[1].split(LAST[title])[0]
    lines = part.split("-" * 100)[1:3]
    marks = [*lines[0].strip("\n").split("\n\n"), lines[1].strip("\n").split("\n\n")[0]]
    count = len(re.findall(r"[+-]?\d+\.\d|none", marks[0].split("\n")[0]))
    rows = []
    for row in marks:
        cells = [""] * (count + 2)
        for line in row.split("\n"):
            edges = [0, 22, *(22 + 8 * n for n in range(1, count + 1)), 100]
            for index, (start, end) in enumerate(pairwise(edges)):
                cells[index] = f"{cells[index]} {line[start:end].strip()}".strip()
        rows.append(cells)
    return rows


def pdf_table(data: bytes, title: str, count: int) -> list[str]:
    """The same table from the places of the letters on the page, one text for each column."""
    page = next(
        p for p in pypdfium2.PdfDocument(data) if title in p.get_textpage().get_text_range()
    )
    text, mm = page.get_textpage(), 72 / 25.4

    def top(words: str) -> float:
        index, _ = text.search(words).get_next()
        return text.get_charbox(index)[3]

    # Under the column titles, down to the next heading.
    upper, lower = top("Final\r\nmark") - 9 * mm, top(LAST[title]) + 1
    edges = [16 * mm, 56 * mm, *((56 + 15 * n) * mm for n in range(1, count + 1)), 200 * mm]
    return [" ".join(text.get_text_bounded(a, lower, b, upper).split()) for a, b in pairwise(edges)]


@pytest.fixture
def reviewed(desk):
    """A project with 70 and 85 marks, and a review with one lower and one higher mark."""

    def make(script: str = "A=70,70 B=85,85", start: str = "A"):
        one = desk(script)
        first, second = one.judges[start]
        marks = [first - 1.5, second + 2]
        assert one.send(start, marks, REASONS).status_code == 201
        one.report = one.path.removesuffix("reviews") + "report"
        one.team = one.path.removesuffix("reviews") + "team-report"
        one.marks = marks
        return one

    return make


def both(client, path: str, query: str = "") -> tuple[str, bytes]:
    txt, pdf = client.get(f"{path}/txt{query}"), client.get(f"{path}/pdf{query}")
    assert (txt.status_code, pdf.status_code) == (200, 200)
    assert txt.headers["content-type"] == "text/plain; charset=utf-8"
    assert pdf.headers["content-type"] == "application/pdf"
    return txt.text, pdf.content


# --- The same content ------------------------------------------------------------------------


def test_txt_and_pdf_show_the_same_marks_changes_and_reasons(reviewed):
    one = reviewed()
    txt, pdf = both(one.client, one.report)
    title = "Final marks and changes"
    rows = txt_table(txt, title)
    a, b = one.judges["A"], one.judges["B"]
    expected = [
        [name, f"{top:.1f}", f"{x:.1f}", f"{y:.1f}", f"{final:.1f}", f"{final - x:+.1f}",
         f"{final - y:+.1f}", reason]
        for name, top, x, y, final, reason in zip(
            ["Working product", "Idea"], [60, 40], a, b, one.marks, REASONS, strict=True
        )
    ]  # fmt: skip
    assert rows[:2] == expected
    assert rows[2] == ["Total", "100.0", "70.0", "85.0", "70.5", "+0.5", "-14.5", ""]
    # The PDF has the same text in every column.
    columns = [" ".join(row[n] for row in rows).strip() for n in range(8)]
    assert pdf_table(pdf, title, 6) == columns
    # And every other word is the same too.
    assert words(txt) == words("\n".join(pages(pdf)))


def test_the_marks_add_up_to_the_final_score(reviewed):
    one = reviewed()
    *rows, total = txt_table(both(one.client, one.report)[0], "Final marks and changes")
    for column in (1, 2, 3, 4):
        assert sum(Decimal(r[column]) for r in rows) == Decimal(total[column])
    assert float(total[4]) == one.event.project(one.id)["score"] == 70.5


def test_the_full_report_has_everything_the_prompt_asks_for(reviewed):
    one = reviewed()
    txt, pdf = both(one.client, one.report)
    result = one.event.result(one.id)["rounds"][-1]["judges"]
    parts = [
        "Open Day", "Team", one.id, "Manually finalised", "Test mode.",
        REASON_TEXT["SCORE_GAP"], "Round 1", "Round 2", "15.0",
        "The reviewer started from the marks of Judge A.", *REASONS,
        "70.5 of 100", WHY, "ADMIN person", "UTC",
    ]  # fmt: skip
    for run in result.values():
        for score in run["scores"]:
            for lost in score["deductions"]:
                evidence = lost["evidence"]
                parts += [lost["reason"], lost["cause"], lost["how_to_improve"]]
                parts += [evidence["file"], evidence["quote"]] if evidence["file"] else []
    for text in (txt, "\n".join(pages(pdf))):
        flat = " ".join(text.split())
        assert [p for p in parts if " ".join(str(p).split()) not in flat] == []


def test_the_screen_shows_the_same_report(reviewed):
    one = reviewed()
    shown = Report.model_validate(one.client.get(one.report).json())
    assert to_text(shown) == both(one.client, one.report)[0]


# --- The team version ------------------------------------------------------------------------


@pytest.mark.parametrize("start", ["A", "B", "EMPTY"])
def test_the_team_version_hides_the_reviewer_and_internal_notes(desk, start):
    one = desk()
    assert one.send(start, [40, 20], REASONS).status_code == 201
    team = one.path.removesuffix("reviews") + "team-report"
    txt, pdf = both(one.client, team)
    screen = one.client.get(team).text
    hidden = [
        "ADMIN", "person", "Reviewer", "reviewer", WHY, "level guide", "Judge", "judge A",
        "SCORE_GAP", REASON_TEXT["SCORE_GAP"], "marks apart", "Gap", "Round", "15.0", "70.0",
        "85.0", "Change from", one.id, "Rubric version",
    ]  # fmt: skip
    for text in (txt, "\n".join(pages(pdf)), screen):
        flat = " ".join(text.split())
        assert [h for h in hidden if h in flat] == []
        for shown in ("Team", "60.0 of 100", "40.0", "20.0", *REASONS, "To improve:"):
            assert shown in flat
    assert words(txt) == words("\n".join(pages(pdf)))
    rows = txt_table(txt, "Your marks")
    assert [r[-1] for r in rows] == [*REASONS, ""]
    assert pdf_table(pdf, "Your marks", 2)[3].split() == " ".join(REASONS).split()


def test_the_team_version_is_marked_as_a_preview_before_publishing(reviewed):
    one = reviewed()
    assert (
        "The results are not published yet, so do not share this." in both(one.client, one.team)[0]
    )


# --- Versions --------------------------------------------------------------------------------


def test_a_changed_review_makes_a_new_report_and_keeps_the_old_one(reviewed):
    one = reviewed()
    before, _ = both(one.client, one.report)
    assert one.send("EMPTY", [10, 10], justification="My first review was wrong, sorry for it."
                    ).status_code == 201  # fmt: skip
    new, _ = both(one.client, one.report)
    old, old_pdf = both(one.client, one.report, "?version=1")
    assert "20.0 of 100" in new and "Report version  2" in new
    assert "70.5 of 100" in old and "Report version  1" in old
    note = "This report was replaced by a newer version. Its marks no longer count."
    assert note in old and note in " ".join(pages(old_pdf)[0].split()) and note not in new
    # Apart from the note and the status, not one word changed.
    changed = words(old) - words(before)
    assert changed == words(note) + words("Replaced by a newer review") - words("Manually")
    assert one.client.get(f"{one.report}?version=3").status_code == 404


def test_a_report_from_an_old_rubric_is_marked_as_superseded(reviewed):
    one = reviewed()
    base, admin = one.event.base, one.event.admin
    rubric = admin.post(f"{base}/rubrics", {}).json()["id"]
    admin.put(f"{base}/rubrics/{rubric}", criteria({"Everything": 100}))
    body = {"projects": 1, "reason": "The mentor asked for a different balance."}
    assert admin.post(f"{base}/rubrics/{rubric}/activate", body).status_code == 200
    one.event.work()
    assert one.client.get(one.report).json()["error"]["code"] == "NO_REPORT"
    old, _ = both(one.client, one.report, "?version=1")
    assert "Superseded. This project was marked again after this review" in old
    assert re.search(r"Rubric version +1\n", old) and "Working product" in old


# --- Automatic scores, failed judges, no judges ----------------------------------------------


@pytest.mark.parametrize(
    ("script", "winner", "other"),
    [("A=82 B=85", "B", "A"), ("A=85 B=82", "A", "B"), ("A=84 B=84", "A", "B"),
     ("A=78,80 B=85,83", "B", "A")],
)  # fmt: skip
def test_an_automatic_score_has_a_report_of_the_winning_judge(evaluated, script, winner, other):
    event, own = evaluated(script)
    path = f"{event.base}/submissions/{own}"
    txt, pdf = both(event.admin, f"{path}/report")
    assert words(txt) == words("\n".join(pages(pdf)))
    score = event.project(own)["score"]
    assert f"{score:.1f} of 100" in txt and f"It is the total of Judge {winner}." in " ".join(
        txt.split()
    )
    assert f"Judge {winner}, Working product" in txt and f"Judge {other}, " not in txt
    assert "Auto-finalised" in txt and "Reviewer" not in txt and "reviewed" not in txt
    team, team_pdf = both(event.admin, f"{path}/team-report")
    assert "To improve:" in team and "Judge" not in team and "Judge" not in pages(team_pdf)[0]


@pytest.mark.parametrize(
    ("script", "said"),
    [
        ("A=78,78 B=85,fail", "Judge B could not complete its evaluation in round 2"),
        ("A=78,invalid B=85,85", "Judge A gave an answer that did not follow the rules in round 2"),
    ],
)
def test_a_failed_judge_is_named_in_the_report(desk, script, said):
    one = desk(script)
    assert one.send("EMPTY", [40, 20]).status_code == 201
    for text in both(one.client, one.path.removesuffix("reviews") + "report"):
        flat = " ".join((text if isinstance(text, str) else "\n".join(pages(text))).split())
        assert said in flat and "none" in flat


def test_a_project_that_no_judge_saw_says_so(event):
    from tests.conftest import Desk

    one = event()
    own = one.upload("Broken", make_zip({"README.md": "# Only words"}))
    one.close()
    assert Desk(one, own).send("EMPTY", [0, 0]).status_code == 201
    txt, pdf = both(one.admin, f"{one.base}/submissions/{own}/report")
    for text in (txt, "\n".join(pages(pdf))):
        flat = " ".join(text.split())
        assert "The judges were never called for this project" in flat
        assert REASON_TEXT["UNSUPPORTED_SUBMISSION"] in flat


def test_no_report_before_there_is_a_final_score(desk):
    one = desk()
    for name in ("report", "team-report"):
        for part in ("", "/txt", "/pdf"):
            reply = one.client.get(one.path.removesuffix("reviews") + name + part)
            assert (reply.status_code, reply.json()["error"]["code"]) == (404, "NO_REPORT")


# --- Who can read it -------------------------------------------------------------------------


def test_who_can_download_which_report(reviewed, as_role):
    one = reviewed()
    people = {role: as_role(role) for role in (Role.REVIEWER, Role.VIEWER)}
    paths = [p + part for p in (one.report, one.team) for part in ("", "/txt", "/pdf")]
    for client, _ in people.values():
        assert {client.get(p).status_code for p in paths} == {404}
    for _, own in people.values():
        one.event.admin.put(f"{one.event.base}/members/{own}")
    reviewer, viewer = people[Role.REVIEWER][0], people[Role.VIEWER][0]
    assert [viewer.get(p).status_code for p in paths] == [403] * 6
    assert [reviewer.get(p).status_code for p in paths] == [200] * 3 + [403] * 3
    assert viewer.get(f"{one.report}/pdf?version=1").status_code == 403
    log = one.event.admin.get("/audit").json()["items"]
    downloads = [r for r in log if r["action"] == "REPORT_DOWNLOADED"]
    assert [(r["actor_name"], r["after"]["format"]) for r in downloads] == [
        ("REVIEWER person", "pdf"), ("REVIEWER person", "txt"),
    ]  # fmt: skip


def test_the_file_name_is_safe(event):
    one = event()
    own = one.upload(
        '../"Ünï; 小明"', make_zip({"README.md": "fake-judges: A=82 B=85", "a.py": "x = 1"})
    )
    one.close()
    one.start()
    reply = one.admin.get(f"{one.base}/submissions/{own}/report/pdf")
    header = reply.headers["content-disposition"]
    assert header.startswith("attachment; filename=\"Report-Uni.pdf\"; filename*=UTF-8''")
    assert "/" not in header and "小" not in header and "%E5%B0%8F" in header
    assert "小明" in "".join(pages(reply.content))


# --- The PDF generator -----------------------------------------------------------------------

NAMES = [
    "नवीन शर्मा", "నవీన్", "தமிழ்", "ಕನ್ನಡ", "മലയാളം", "বাংলা", "ગુજરાતી", "ਪੰਜਾਬੀ", "ଓଡ଼ିଆ",
    "محمد", "שלום", "ไทย", "小明", "김민수", "Łukasz Żółć", "Ωμέγα", "Привет", "🚀",
]  # fmt: skip


def test_a_pdf_never_loads_anything(monkeypatch, tmp_path):
    secret = tmp_path / "secret.txt"
    secret.write_text("TOP SECRET CONTENT")

    def refuse(*_args, **_more):
        raise AssertionError("the PDF generator used the network")

    monkeypatch.setattr(socket, "socket", refuse)
    monkeypatch.setattr(socket, "create_connection", refuse)
    nasty = (
        f'<img src="http://example.com/x.png"> <img src="file://{secret}"> [x](file://{secret}) '
        f"<iframe src={secret}></iframe> ![a](http://example.com/a.png) **b** {{nb}} %PDF (x) endstream"
    )
    data = to_pdf(
        Report(
            title=nasty,
            blocks=[
                Heading(text=nasty), Paragraph(text=nasty), Facts(rows=[(nasty, nasty)]),
                Table(columns=["C", "Final mark", "Why"], text_last=True, rows=[[nasty, "1", nasty]]),
                Items(title=nasty, items=[Item(title=nasty, lines=[nasty])]),
            ],
        ),
        fonts(),
    )  # fmt: skip
    text = " ".join(" ".join(pages(data)).split())
    assert "TOP SECRET" not in text and "{nb}" in text and "**b**" in text and "<img" in text
    for active in (b"/URI", b"/Launch", b"/JavaScript", b"/JS", b"/EmbeddedFile", b"/Subtype /Image",
                   b"/Annots", b"/GoToR"):  # fmt: skip
        assert active not in data


def test_opening_a_pdf_only_sets_the_view():
    """The library always writes an open action. It may only point to a page, never run anything."""
    data = to_pdf(Report(title="Team", blocks=[Paragraph(text="Words")]), fonts())
    actions = re.findall(rb"/OpenAction\s*(.{0,40})", data)
    assert all(re.match(rb"\[\d+ 0 R /(FitH null|Fit|XYZ [^\]]*)\]", a) for a in actions)


def test_pillow_is_not_installed():
    """Without it the PDF library cannot open an image, and we do not ship its known bug."""
    with pytest.raises(ModuleNotFoundError):
        __import__("PIL")


def test_mixed_languages_over_many_pages_keep_every_letter():
    """Every line starts with the right font, also after another font or on a new page."""
    line = "Łukasz 小明 said: payment 김민수 works 🚀 for Привет and all. "
    report = Report(
        title="小明 team",
        blocks=[
            Table(columns=["C", "Final mark", "Why"], text_last=True, rows=[["数" * 30, "1.0", line * 40]]),
            Items(title=line, items=[Item(title=line, lines=[line * 5, "plain words"])] * 30),
        ],
    )  # fmt: skip
    shown = pages(to_pdf(report, fonts()))
    flat = "".join("".join(shown).split())
    times = 40 + 1 + 30 * 6
    assert len(shown) > 3
    for part in ("Łukasz", "小明", "payment", "김민수", "🚀", "Привет"):
        assert flat.count(part) == times + (part == "小明")
    assert flat.count("plainwords") == 30


@pytest.mark.parametrize("name", NAMES)
def test_names_in_other_languages_are_drawn(name):
    """No missing letters, in the text and in bold."""
    report = Report(title=name, blocks=[Paragraph(text=name), Paragraph(text=name, strong=True)])
    assert "U+" not in "".join(pages(to_pdf(report, fonts())))
    assert name in to_text(report)


def test_a_letter_without_a_font_shows_its_number():
    report = Report(title="Team", blocks=[Paragraph(text="Bird \U00013080 end")])
    assert "Bird [U+13080] end" in pages(to_pdf(report, fonts()))[0]


def test_hidden_and_reversing_characters_are_removed():
    text = "safe\u202egnp.exe\u202c \x1b[31mred\x00 a\u200bb \u2066x\u2069"
    report = Report(title="Team", blocks=[Paragraph(text=text)])
    assert "safegnp.exe [31mred ab x" in to_text(report)
    assert "safegnp.exe [31mred ab x" in pages(to_pdf(report, fonts()))[0]


def test_long_text_goes_over_pages_and_nothing_is_lost():
    many = " ".join(f"word{n}" for n in range(700))
    wide = "数" * 2000 + "x" * 1500  # No spaces, so it has to be cut.
    report = Report(
        title="Team",
        blocks=[
            Table(columns=["Criterion", "Final mark", "Reason"], text_last=True,
                  rows=[["One", "10.0", many], ["Two", "20.0", wide], ["Three", "30.0", "End."]]),
            Paragraph(text=many),
        ],
    )  # fmt: skip
    shown = pages(to_pdf(report, fonts()))
    text = "\n".join(shown)
    assert len(shown) > 3
    for number, page in enumerate(shown, 1):
        assert f"Page {number} of {len(shown)}" in page
    assert "\x05" not in text  # Letters drawn with the wrong font.
    counted = words(text)
    assert all(counted[f"word{n}"] == 2 for n in range(700))
    assert (text.count("数"), text.count("x")) == (2000, 1500)
    assert text.index("20.0") < text.index("30.0")


def test_a_normal_report_is_fast(reviewed):
    one = reviewed()
    start = time.monotonic()
    assert one.client.get(f"{one.report}/pdf").status_code == 200
    assert time.monotonic() - start < 3


def test_the_screen_uses_the_same_words_for_reason_codes():
    source = Path(__file__).parents[2] / "frontend/src/features/review/types.ts"
    found = dict(re.findall(r'^  ([A-Z_]+): "(.+)",$', source.read_text(), re.M))
    assert {code: found.get(code) for code in REASON_TEXT} == REASON_TEXT


def test_every_download_of_a_report_is_the_same_file(desk):
    one = desk()
    assert one.send("EMPTY", [40, 20]).status_code == 201
    base = f"{one.event.base}/submissions/{one.id}"
    for path in ("report/pdf", "report/txt", "team-report/pdf"):
        first = one.event.admin.get(f"{base}/{path}").content
        time.sleep(1.1)  # A PDF stores its date in whole seconds.
        assert one.event.admin.get(f"{base}/{path}").content == first
