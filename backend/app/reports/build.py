"""Turns the facts into the parts of a report: the full one, and the one for the team."""

from collections.abc import Iterable
from datetime import UTC, datetime
from decimal import Decimal

from app.models import Start
from app.reports.blocks import Block, Facts, Heading, Item, Items, Paragraph, Report, Table
from app.reports.facts import CriterionFacts, Lost, ReportFacts

# The same words as on the review screen (frontend/src/features/review/types.ts).
REASON_TEXT = {
    "SCORE_GAP": "The judges were still more than 5 marks apart in the last round.",
    "MODEL_FAILED": "One of the judges could not complete its evaluation.",
    "INVALID_OUTPUT": "One of the judges returned an answer that did not follow the rules.",
    "WEAK_EVIDENCE": "Too much of the cited evidence could not be found in the project.",
    "INJECTION_SUSPECTED": "The project contains text that may try to influence the judges.",
    "TRIMMED_CORE": ("The project was too large, so some main source code was left out."),
    "UNSUPPORTED_SUBMISSION": "The ZIP was unsafe or contained no source code.",
}
TEST_MODE = "Test mode. The judges were a test program, not real models. Do not use these marks."
NOT_PUBLISHED = "Preview for the Admin. The results are not published yet, so do not share this."


def _mark(value: Decimal | None) -> str:
    return "none" if value is None else f"{value:.1f}"


def _change(final: Decimal, judge: Decimal | None) -> str:
    if judge is None:
        return "none"
    return f"{final - judge:+.1f}" if final != judge else "0.0"


def _date(value: datetime) -> str:
    return f"{value.astimezone(UTC):%d %B %Y, %H:%M} UTC"


def _total(values: Iterable[Decimal | None]) -> Decimal | None:
    found = list(values)
    return None if None in found else sum((v for v in found if v is not None), Decimal(0))


def _reviewer_reason(c: CriterionFacts) -> str:
    return c.reason or "Not changed"


def _why(facts: ReportFacts) -> list[Block]:
    blocks: list[Block] = [Heading(text="Why a person reviewed this project")]
    blocks += [Paragraph(text=REASON_TEXT.get(code, code)) for code in facts.codes]
    if facts.problem:
        blocks.append(Paragraph(text=facts.problem))
    return blocks


def _rounds(facts: ReportFacts) -> list[Block]:
    if not facts.rounds:
        return [
            Paragraph(text="The judges were never called for this project, so they gave no marks.")
        ]
    blocks: list[Block] = [
        Table(
            columns=["Round", "Judge A", "Judge B", "Gap"],
            text_last=False,
            rows=[
                [f"Round {r.round}", _mark(r.total_a), _mark(r.total_b), _mark(r.gap)]
                for r in facts.rounds
            ],
        )
    ]
    for r in facts.rounds:
        for judge, failed in (("A", r.failed_a), ("B", r.failed_b)):
            if failed:
                blocks.append(
                    Paragraph(
                        text=f"Judge {judge} {failed} in round {r.round}, so it has no marks."
                    )
                )
    return blocks


def _marks(facts: ReportFacts) -> list[Block]:
    manual = facts.version is not None
    a, b = _total(c.a for c in facts.criteria), _total(c.b for c in facts.criteria)
    started = {
        Start.A: "The reviewer started from the marks of Judge A.",
        Start.B: "The reviewer started from the marks of Judge B.",
        Start.EMPTY: "The reviewer started from an empty form.",
    }
    total = ["Total", "100.0", _mark(a), _mark(b), _mark(facts.final_score)]
    columns = ["Criterion", "Max.", "Judge A", "Judge B", "Final mark"]
    rows = [
        [c.name, _mark(c.maximum), _mark(c.a), _mark(c.b), _mark(c.final)] for c in facts.criteria
    ]
    if not manual:
        return [
            Heading(text="Marks"),
            Table(columns=columns, text_last=False, rows=rows, total=total),
        ]
    for row, c in zip(rows, facts.criteria, strict=True):
        row += [_change(c.final, c.a), _change(c.final, c.b), _reviewer_reason(c)]
    total += [_change(facts.final_score, a), _change(facts.final_score, b), ""]
    return [
        Heading(text="Final marks and changes"),
        Paragraph(text=started[facts.started_from]),
        Table(
            columns=[*columns, "Change from A", "Change from B", "Reviewer's reason"],
            text_last=True,
            rows=rows,
            total=total,
        ),
    ]


def _lost(item: Lost) -> Item:
    note = "" if item.confirmed else " (not confirmed in the project)"
    return Item(
        title=f"{_mark(item.marks)} marks lost: {item.reason}",
        lines=[
            f"Cause: {item.cause}",
            f"Evidence{note}: {item.where}",
            f"To improve: {item.improve}",
        ],
    )


def _losses(facts: ReportFacts, judges: tuple[str, ...]) -> list[Block]:
    blocks: list[Block] = [Heading(text="Why marks were lost")]
    if not facts.rounds:
        return [
            *blocks,
            Paragraph(text="No judge marked this project. Read the reviewer's reasons."),
        ]
    last = facts.rounds[-1]
    failed = {"A": last.failed_a, "B": last.failed_b}
    for judge in judges:
        if failed[judge]:
            blocks.append(
                Paragraph(
                    text=f"Judge {judge} {failed[judge]}, so it gave no reasons.", strong=True
                )
            )
            continue
        found = False
        for c in facts.criteria:
            if lost := c.lost_a if judge == "A" else c.lost_b:
                found = True
                blocks.append(
                    Items(title=f"Judge {judge}, {c.name}", items=[_lost(item) for item in lost])
                )
        if not found:
            blocks.append(Paragraph(text=f"Judge {judge} took no marks away."))
    return blocks


def full(facts: ReportFacts, status: str, note: str | None = None) -> Report:
    """For Admins and assigned Reviewers."""
    rows = [
        ("Hackathon", facts.hackathon),
        ("Team", facts.team),
        ("Submission ID", str(facts.submission_id)),
        ("Rubric version", str(facts.rubric_version)),
        ("Date", _date(facts.date)),
        ("Status", status),
    ]
    manual = facts.version is not None
    if manual:
        rows.insert(4, ("Report version", str(facts.version)))
    blocks: list[Block] = [Paragraph(text=note, strong=True)] if note else []
    if facts.test_mode:
        blocks.append(Paragraph(text=TEST_MODE, strong=True))
    blocks.append(Facts(rows=rows))
    if manual:
        blocks += [*_why(facts), *_rounds(facts), *_marks(facts), *_losses(facts, ("A", "B"))]
        blocks += [
            Heading(text="Final score"),
            Paragraph(text=f"{_mark(facts.final_score)} of 100", strong=True),
            Paragraph(text=facts.justification or ""),
            Facts(rows=[("Reviewer", facts.reviewer or ""), ("Reviewed", _date(facts.date))]),
        ]
        return Report(title=f"Review report: {facts.team}", blocks=blocks, decided_at=facts.date)
    judge = facts.started_from.value
    blocks += [
        Heading(text="How the score was decided"),
        Paragraph(
            text="The judges were 5 marks or less apart, so the higher total of the last round is "
            f"the final score. It is the total of Judge {judge}. No person changed it."
        ),
        *_rounds(facts),
        *_marks(facts),
        *_losses(facts, (judge,)),
        Heading(text="Final score"),
        Paragraph(text=f"{_mark(facts.final_score)} of 100", strong=True),
    ]
    return Report(title=f"Score report: {facts.team}", blocks=blocks, decided_at=facts.date)


def _advice(facts: ReportFacts, c: CriterionFacts) -> Items | None:
    """How to get the marks that are missing in the final mark."""
    if c.final >= c.maximum:
        return None
    lost = {Start.A: c.lost_a, Start.B: c.lost_b, Start.EMPTY: [*c.lost_a, *c.lost_b]}
    items = []
    for item in lost[facts.started_from]:
        # After a change by a person, the judge's numbers no longer add up to the final mark.
        title = item.reason if c.changed else f"{_mark(item.marks)} marks lost: {item.reason}"
        lines = [f"Evidence: {item.where}"] if item.confirmed else []
        items.append(Item(title=title, lines=[*lines, f"To improve: {item.improve}"]))
    return Items(title=c.name, items=items) if items else None


def for_team(facts: ReportFacts, published: bool) -> Report:
    """Written for the team. It has only what is added here: no reviewer, no reason codes, no
    overall justification, and nothing about the judges."""
    blocks: list[Block] = [] if published else [Paragraph(text=NOT_PUBLISHED, strong=True)]
    if facts.test_mode:
        blocks.append(Paragraph(text=TEST_MODE, strong=True))
    blocks += [
        Facts(
            rows=[
                ("Hackathon", facts.hackathon),
                ("Team", facts.team),
                ("Final score", f"{_mark(facts.final_score)} of 100"),
            ]
        ),
        Heading(text="Your marks"),
    ]
    changed = any(c.changed for c in facts.criteria)
    columns = ["Criterion", "Max.", "Final mark", *(["Reason for the mark"] if changed else [])]
    rows = [[c.name, _mark(c.maximum), _mark(c.final)] for c in facts.criteria]
    total = ["Total", "100.0", _mark(facts.final_score)]
    if changed:
        for row, c in zip(rows, facts.criteria, strict=True):
            below = "Full marks" if c.final == c.maximum else "See below"
            row.append((c.reason or "") if c.changed else below)
        total.append("")
    blocks.append(Table(columns=columns, text_last=changed, rows=rows, total=total))
    advice = [found for c in facts.criteria if (found := _advice(facts, c))]
    blocks.append(Heading(text="How to improve"))
    if advice:
        blocks += advice
    else:
        blocks.append(Paragraph(text="There are no more suggestions for this project."))
    return Report(title=f"Results for {facts.team}", blocks=blocks, decided_at=facts.date)
