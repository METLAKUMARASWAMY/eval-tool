from collections import defaultdict
from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select

from app.api.deps import AdminHackathon, AdminUser, Db, lock_hackathon
from app.core.config import get_settings
from app.core.errors import AppError, not_found
from app.models import (
    CalibrationResult,
    CalibrationRun,
    GoldSample,
    Hackathon,
    Rubric,
    RunState,
    Submission,
)
from app.schemas.overview import (
    CalibrationOut,
    CalibrationProject,
    CalibrationStart,
    HumanScoresIn,
    MetricsOut,
    RunOut,
    RunReport,
    SampleOut,
)
from app.schemas.results import PlanOut
from app.services import audit, calibration, evaluation

router = APIRouter(prefix="/hackathons/{hackathon_id}/calibration", tags=["calibration"])
TEST_LABEL = "Test mode, not real accuracy"


def _calibration_set(hackathon: AdminHackathon) -> Hackathon:
    if not hackathon.is_calibration:
        raise not_found("calibration set")
    return hackathon


CalibrationSet = Annotated[Hackathon, Depends(_calibration_set)]


def _run(db: Db, run: CalibrationRun) -> RunOut:
    done = db.scalar(
        select(func.count())
        .select_from(CalibrationResult)
        .where(CalibrationResult.run_id == run.id)
    )
    return RunOut(
        number=run.number,
        state=run.state,
        mode=run.mode,
        label=None if run.mode == "live" else TEST_LABEL,
        judge_a=run.judge_a,
        judge_b=run.judge_b,
        rubric_version=db.get_one(Rubric, run.rubric_id).version,
        projects=run.projects,
        repeat=run.repeat,
        done=done or 0,
        started_at=run.started_at,
        finished_at=run.finished_at,
    )


def _report(db: Db, run: CalibrationRun) -> RunReport:
    rows = db.execute(
        select(CalibrationResult, Submission.team_name)
        .join(Submission, Submission.id == CalibrationResult.submission_id)
        .where(CalibrationResult.run_id == run.id)
        .order_by(Submission.team_key, CalibrationResult.repeat)
    )
    teams: dict[str, list[CalibrationResult]] = defaultdict(list)
    for result, team in rows:
        teams[team].append(result)

    def measure(field: str) -> MetricsOut:
        pairs: list[list[calibration.Pair]] = [
            [(r.human_score, value) for r in repeats if (value := getattr(r, field)) is not None]
            for repeats in teams.values()
        ]
        return MetricsOut.model_validate(calibration.measure(pairs))

    def numbers(values: list[Decimal | None]) -> list[float | None]:
        return [None if v is None else float(v) for v in values]

    everything = [r for repeats in teams.values() for r in repeats]
    return RunReport(
        app=measure("final_score"),
        judge_a=measure("total_a"),
        judge_b=measure("total_b"),
        results=len(everything),
        without_score=sum(r.final_score is None for r in everything),
        projects=[
            CalibrationProject(
                team_name=team,
                human_score=float(repeats[0].human_score),
                final=numbers([r.final_score for r in repeats]),
                judge_a=numbers([r.total_a for r in repeats]),
                judge_b=numbers([r.total_b for r in repeats]),
                reasons=sorted({code for r in repeats for code in r.reasons}),
            )
            for team, repeats in teams.items()
        ],
    )


def _out(db: Db, hackathon: Hackathon, number: int | None = None) -> CalibrationOut:
    runs = db.scalars(
        select(CalibrationRun)
        .where(CalibrationRun.hackathon_id == hackathon.id)
        .order_by(CalibrationRun.number.desc())
    ).all()
    chosen = next((r for r in runs if number in (None, r.number)), None)
    if number is not None and chosen is None:
        raise not_found("calibration run")
    plan = evaluation.estimate(db, hackathon, get_settings(), again=True)
    _, money = evaluation.spent(db, hackathon.id)
    times = calibration.REPEATS
    return CalibrationOut(
        samples=[
            SampleOut(id=s.id, team_name=s.team_name, human_score=score)
            for s, score in calibration.samples(db, hackathon.id)
        ],
        blockers=calibration.blockers(db, hackathon),
        min_projects=calibration.MIN_PROJECTS,
        repeats=times,
        plan=PlanOut(
            projects=plan.projects,
            tokens=plan.tokens * times,
            cost=float(plan.cost * times),
            tokens_two_rounds=plan.tokens_two_rounds * times,
            cost_two_rounds=float(plan.cost_two_rounds * times),
        ),
        spent_usd=float(money),
        max_budget_usd=hackathon.max_budget_usd,
        runs=[_run(db, r) for r in runs],
        run=_run(db, chosen) if chosen else None,
        # Never a report from a part of the results, because it could look better than it is.
        report=_report(db, chosen) if chosen and chosen.state == RunState.DONE else None,
    )


@router.get("")
def get_calibration(
    hackathon: CalibrationSet, db: Db, run: Annotated[int | None, Query(ge=1, le=100_000)] = None
) -> CalibrationOut:
    return _out(db, hackathon, run)


@router.put("/scores")
def save_human_scores(
    body: HumanScoresIn, hackathon: CalibrationSet, admin: AdminUser, db: Db
) -> CalibrationOut:
    lock_hackathon(db, hackathon)
    calibration.not_running(db, hackathon)
    allowed = {s.id: (s.team_name, score) for s, score in calibration.samples(db, hackathon.id)}
    before: dict[str, str | None] = {}
    after: dict[str, str] = {}
    for item in body.scores:
        if item.submission_id not in allowed:
            raise AppError(
                400, "WRONG_PROJECT", "One of these projects does not take part. Reload the page."
            )
        team, old = allowed[item.submission_id]
        if old == item.human_score:
            continue
        before[team], after[team] = None if old is None else str(old), str(item.human_score)
        sample = db.get(GoldSample, item.submission_id)
        if sample:
            sample.human_score = item.human_score
            sample.entered_by, sample.entered_at = admin.user.id, datetime.now(UTC)
        else:
            db.add(
                GoldSample(
                    submission_id=item.submission_id,
                    human_score=item.human_score,
                    entered_by=admin.user.id,
                )
            )
        db.flush()
    if after:
        audit.record(
            db,
            admin.actor,
            "HUMAN_SCORES_CHANGED",
            "hackathon",
            hackathon.id,
            hackathon_id=hackathon.id,
            before=before,
            after=after,
        )
    db.commit()
    return _out(db, hackathon)


@router.post("", status_code=201)
def start_calibration(
    body: CalibrationStart, hackathon: CalibrationSet, admin: AdminUser, db: Db
) -> CalibrationOut:
    lock_hackathon(db, hackathon)
    run = calibration.start(
        db, hackathon, get_settings(), admin.user.id, body.projects, body.max_budget_usd
    )
    audit.record(
        db,
        admin.actor,
        "CALIBRATION_STARTED",
        "calibration",
        run.id,
        hackathon_id=hackathon.id,
        after={
            "run": run.number,
            "projects": run.projects,
            "mode": run.mode,
            "judge_a": run.judge_a,
            "judge_b": run.judge_b,
            "budget_usd": str(body.max_budget_usd) if body.max_budget_usd else None,
        },
    )
    db.commit()
    return _out(db, hackathon)


@router.post("/stop")
def stop_calibration(hackathon: CalibrationSet, admin: AdminUser, db: Db) -> CalibrationOut:
    lock_hackathon(db, hackathon)
    run = calibration.stop(db, hackathon, get_settings())
    audit.record(
        db,
        admin.actor,
        "CALIBRATION_STOPPED",
        "calibration",
        run.id,
        hackathon_id=hackathon.id,
        after={"run": run.number, "repeat": run.repeat},
    )
    db.commit()
    return _out(db, hackathon)
