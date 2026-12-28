"""The dashboard, the results with the leaderboard, and the CSV file."""

import csv
import io
from collections.abc import Iterable
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from app.api.deps import CurrentUser, Db, MemberHackathon
from app.api.submissions import team_key
from app.core.errors import AppError
from app.models import Hackathon, Role, SubmissionStatus
from app.reports.build import REASON_TEXT
from app.schemas.overview import (
    CriterionAverageOut,
    DashboardOut,
    DashboardPublic,
    JudgeUsage,
    Point,
    QueueNowOut,
    ResultPublic,
    ResultRow,
    ResultsOut,
    ResultsPublic,
    Spending,
    StatusCount,
)
from app.services import audit, dashboard, evaluation, results, usage
from app.services.results import Has, Results, Row, ShownStatus, Sort, Wanted

router = APIRouter(prefix="/hackathons/{hackathon_id}", tags=["results"])


def _ranked_hackathon(hackathon: MemberHackathon) -> Hackathon:
    if hackathon.is_calibration:
        raise AppError(
            409, "CALIBRATION", "A calibration set has no results. Look at its Calibration page."
        )
    return hackathon


def _load(
    db: Db, identity: CurrentUser, hackathon: Annotated[Hackathon, Depends(_ranked_hackathon)]
) -> Results:
    found = results.load(db, hackathon)
    return results.for_viewer(found) if identity.user.role == Role.VIEWER else found


# Everything here starts from this, so a Viewer's data is always reduced before it is used.
Allowed = Annotated[Results, Depends(_load)]
Marks = Annotated[Decimal | None, Query(ge=0, le=100, decimal_places=1)]


def _wanted(
    status: ShownStatus | None = None,
    search: Annotated[str, Query(max_length=120)] = "",
    has: Has | None = None,
    score_min: Marks = None,
    score_max: Marks = None,
    gap_min: Marks = None,
    gap_max: Marks = None,
    sort: Sort = Sort.TEAM,
    descending: bool = False,
) -> Wanted:
    key = team_key(search)
    return Wanted(
        status, key, has, score_min, score_max, gap_min, gap_max, sort, descending
    )  # fmt: skip


Filter = Annotated[Wanted, Depends(_wanted)]


@router.get("/results")
def list_results(
    found: Allowed,
    wanted: Filter,
    identity: CurrentUser,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 25,
) -> ResultsOut | ResultsPublic:
    rows = results.select_rows(found.rows, wanted)
    shown = rows[(page - 1) * page_size : page * page_size]
    base = {
        "total": len(rows),
        "page": page,
        "page_size": page_size,
        "provisional": found.provisional,
        "rubric_version": found.rubric_version,
    }
    if identity.user.role == Role.VIEWER:
        return ResultsPublic(items=[ResultPublic.model_validate(r) for r in shown], **base)
    items = [ResultRow.model_validate(r) for r in shown]
    return ResultsOut(items=items, test_mode=found.test_mode, **base)


# A spreadsheet runs a cell that starts with one of these. The last four are their wide forms.
_FORMULA = ("=", "+", "-", "@", "\uff1d", "\uff0b", "\uff0d", "\uff20")


def safe_cell(text: str) -> str:
    """An apostrophe in front makes a spreadsheet show the text instead of running it."""
    return (
        f"'{text}"
        if text.lstrip().startswith(_FORMULA) or text.startswith(("\t", "\r", "\n"))
        else text
    )


def _number(value: Decimal | int | None) -> str:
    return "" if value is None else str(value)


def _words(status: str) -> str:
    return status.replace("_", " ").capitalize()


def to_csv(found: Results, rows: Iterable[Row], viewer: bool) -> str:
    out = io.StringIO()
    writer = csv.writer(out, quoting=csv.QUOTE_MINIMAL, lineterminator="\r\n")
    header = ["Rank", "Team", "Status", "Final score", "Score is", "Rubric version"]
    more = ["Judge A", "Judge B", "Gap", "Round", "Decided by", "Reasons for review", "Test mode"]
    writer.writerow(header if viewer else header + more)
    state = "Provisional" if found.provisional else "Final"
    for r in rows:
        scored = r.score is not None
        cells = [
            _number(r.rank),
            safe_cell(r.team_name),
            _words(r.status),
            _number(r.score),
            state if scored else "",
            _number(found.rubric_version) if scored else "",
        ]
        if not viewer:
            cells += [
                _number(r.judge_a),
                _number(r.judge_b),
                _number(r.gap),
                _number(r.round),
                ("Person" if r.by_person else "Judges") if scored else "",
                safe_cell(" ".join(REASON_TEXT.get(code, code) for code in r.reasons)),
                "Test mode, not real scores" if found.test_mode else "",
            ]
        writer.writerow(cells)
    # The mark at the start tells Excel that names are in UTF-8.
    return "\ufeff" + out.getvalue()


@router.get("/results/csv", response_class=Response)
def export_results(
    found: Allowed, wanted: Filter, hackathon: MemberHackathon, identity: CurrentUser, db: Db
) -> Response:
    """The same rows and columns as on the screen, without pages."""
    rows = results.select_rows(found.rows, wanted)
    data = to_csv(found, rows, identity.user.role == Role.VIEWER)
    audit.record(
        db,
        identity.actor,
        "RESULTS_EXPORTED",
        "hackathon",
        hackathon.id,
        hackathon_id=hackathon.id,
        after={"rows": len(rows), "provisional": found.provisional},
    )
    db.commit()
    return Response(
        data.encode(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="results.csv"; '
            "filename*=UTF-8''results.csv"
        },
    )


def _spending(db: Db, hackathon: Hackathon) -> Spending:
    _, money = evaluation.spent(db, hackathon.id)
    return Spending(
        spent_usd=float(money),
        max_budget_usd=hackathon.max_budget_usd,
        warning=usage.near(money, hackathon.max_budget_usd),
        paused=hackathon.evaluation_paused,
        judges=[JudgeUsage.model_validate(j) for j in usage.by_judge(db, hackathon.id)],
    )


@router.get("/dashboard")
def get_dashboard(
    found: Allowed, hackathon: MemberHackathon, identity: CurrentUser, db: Db
) -> DashboardOut | DashboardPublic:
    counts = found.counts()
    public = DashboardPublic(
        total=len(found.rows),
        statuses=[StatusCount(status=s, count=counts[s]) for s in ShownStatus if counts.get(s)],
        provisional=found.provisional,
        published_at=hackathon.published_at,
        rubric_version=found.rubric_version,
        scores=[float(r.score) for r in found.rows if r.score is not None],
    )
    if identity.user.role == Role.VIEWER:
        return public
    waiting = [r for r in found.rows if r.status == SubmissionStatus.NEEDS_REVIEW]
    return DashboardOut(
        **public.model_dump(),
        test_mode=found.test_mode,
        points=[Point.model_validate(r) for r in found.rows if r.gap is not None],
        criteria=[CriterionAverageOut.model_validate(c) for c in dashboard.criteria(db, found)],
        queue=QueueNowOut.model_validate(dashboard.queue(db, hackathon)),
        next_review=waiting[0].id if waiting else None,
        usage=_spending(db, hackathon) if identity.user.role == Role.ADMIN else None,
    )
