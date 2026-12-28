"""The EVALUATE and VERIFY stages.

EVALUATE asks both judges, each in its own thread, and saves each answer on its own.
VERIFY is the only code that reads both answers, and only after both have finished.
"""

import logging
from concurrent.futures import Future, ThreadPoolExecutor, wait
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Judge, get_core_settings, get_worker_settings
from app.judges.client import Call, JudgeClient, Judgement, JudgeSetupError
from app.models import (
    CriterionScore,
    Hackathon,
    Job,
    JobKind,
    JobState,
    LlmUsage,
    ModelRun,
    Outcome,
    PackedFile,
    Rubric,
    RunStatus,
    Submission,
    SubmissionStatus,
    Verification,
)
from app.services import audit, calibration, evaluation, gate, jobs, problem
from app.services.evidence import is_valid, packed_files
from app.services.scoring import Marks, decide
from app.services.status import move
from app.worker.alive import ALIVE

log = logging.getLogger("app.worker")


def locked(db: Session, job_id: int) -> tuple[Job, Hackathon]:
    """Lock the hackathon first, everywhere, so two changes never wait for each other."""
    hackathon_id = db.scalars(select(Job.hackathon_id).where(Job.id == job_id)).one()
    hackathon = db.scalars(
        select(Hackathon).where(Hackathon.id == hackathon_id).with_for_update()
    ).one()
    return db.scalars(select(Job).where(Job.id == job_id).with_for_update()).one(), hackathon


def _put_back(db: Session, job: Job, why: str, at: datetime | None = None) -> None:
    """Not a failed attempt: the job waits for something else."""
    job.state, job.attempts = JobState.QUEUED, max(0, job.attempts - 1)
    job.run_after, job.error = at or datetime.now(UTC), why
    jobs.note(db, job, "WAITING", why)


def _pause(db: Session, job: Job, hackathon: Hackathon, reason: str, why: str) -> None:
    hackathon.evaluation_paused = reason
    _put_back(db, job, why)
    audit.record(
        db,
        audit.Actor(),
        "EVALUATION_PAUSED",
        "hackathon",
        hackathon.id,
        hackathon_id=hackathon.id,
        after={"reason": reason, "detail": why},
    )


def _runs(db: Session, submission_id: UUID, round_number: int) -> dict[str, ModelRun]:
    rows = db.scalars(
        select(ModelRun).where(
            ModelRun.submission_id == submission_id,
            ModelRun.round == round_number,
            ModelRun.superseded_at.is_(None),
        )
    )
    return {run.judge: run for run in rows}


def _begin(make: sessionmaker[Session], job_id: int) -> tuple[UUID, int, list[Judge]] | None:
    """Check everything that must be true before a token is used. None: do nothing now."""
    settings = get_core_settings()
    with make() as db:
        job, hackathon = locked(db, job_id)
        submission = db.get_one(Submission, job.submission_id, with_for_update=True)
        round_number = job.round or 1
        if submission.status not in (SubmissionStatus.QUEUED, SubmissionStatus.EVALUATING):
            jobs.finish(db, job, "Not needed any more")
            db.commit()
            return None
        if not hackathon.evaluation_started_at:
            if submission.status == SubmissionStatus.EVALUATING:
                move(submission, SubmissionStatus.QUEUED)
            jobs.finish(db, job, "The evaluation was cancelled")
            db.commit()
            return None
        try:
            gate.release(db, submission.id)
        except gate.NotReleased as refused:
            # For example a late project arrived. It is queued again after the next check.
            if submission.status == SubmissionStatus.EVALUATING:
                move(submission, SubmissionStatus.QUEUED)
            jobs.finish(db, job, f"Waiting. {refused}")
            db.commit()
            return None
        missing = [
            j for j in settings.judges if j.name not in _runs(db, submission.id, round_number)
        ]
        need = evaluation.request_tokens(db, hackathon, submission.id)
        output = settings.judge_max_output_tokens
        if evaluation.judges_changed(hackathon, settings):
            _pause(
                db, job, hackathon, evaluation.JUDGES_CHANGED,
                "The judges in the server settings are not the ones this evaluation started with.",
            )  # fmt: skip
            db.commit()
            return None
        too_long = [j for j in missing if need[j.name] + output > j.context]
        if too_long:
            _pause(
                db, job, hackathon, evaluation.JUDGE_SETUP,
                f"Judge {too_long[0].name} cannot read a request of this size.",
            )  # fmt: skip
            db.commit()
            return None
        _, used = evaluation.spent(db, hackathon.id)
        price = sum((evaluation.cost(j, need[j.name], output) for j in missing), Decimal(0))
        if hackathon.max_budget_usd is not None and used + price > hackathon.max_budget_usd:
            _pause(
                db, job, hackathon, evaluation.BUDGET,
                "The next project could cost more than what is left of the budget.",
            )  # fmt: skip
            db.commit()
            return None
        for judge in missing:
            free = [
                limit.free_at
                for limit in evaluation.limits(db, judge, need[judge.name] + output)
                if limit.free_at
            ]
            if free:
                why = f"Judge {judge.name} reached the token limit of its provider."
                _put_back(db, job, why, max(free))
                db.commit()
                return None
        if submission.status == SubmissionStatus.QUEUED:
            move(submission, SubmissionStatus.EVALUATING)
        db.commit()
        return submission.id, round_number, missing


def _ask(
    make: sessionmaker[Session], judge: Judge, submission_id: UUID, hackathon_id: UUID, number: int
) -> None:
    """One judge, from question to saved answer. It never reads a result."""
    settings = get_core_settings()
    keys = get_worker_settings()

    def release(project: UUID) -> gate.JudgeInput:
        with make() as db:
            return gate.release(db, project)

    def record(call: Call) -> None:
        """Saved at once, so the cost is known even if the worker stops."""
        with make() as db:
            db.add(
                LlmUsage(
                    hackathon_id=hackathon_id,
                    submission_id=submission_id,
                    round=number,
                    judge=judge.name,
                    attempt=call.attempt,
                    model=judge.model,
                    mode=settings.llm_mode,
                    result=call.result,
                    input_tokens=call.input_tokens,
                    output_tokens=call.output_tokens,
                    milliseconds=call.milliseconds,
                    cost_usd=evaluation.cost(judge, call.input_tokens, call.output_tokens),
                )
            )
            db.commit()

    client = JudgeClient(
        release,
        judge,
        keys.judge_a_api_key if judge.name == "A" else keys.judge_b_api_key,
        max_output_tokens=settings.judge_max_output_tokens,
        timeout=settings.judge_timeout_seconds,
    )
    started = datetime.now(UTC)
    judgement = client.ask(submission_id, check_again=number == 2, on_call=record)
    with make() as db:
        _save(db, judge, submission_id, hackathon_id, number, judgement, started)
        db.commit()


def _save(
    db: Session,
    judge: Judge,
    submission_id: UUID,
    hackathon_id: UUID,
    number: int,
    judgement: Judgement,
    started: datetime,
) -> None:
    hackathon = db.get_one(Hackathon, hackathon_id, with_for_update=True)
    submission = db.get_one(Submission, submission_id, populate_existing=True)
    rubric = gate.active_rubric(db, hackathon.id)
    if (
        submission.status != SubmissionStatus.EVALUATING
        or rubric is None
        or rubric.id != judgement.rubric_id
        or problem.current(db, hackathon.id).id != judgement.problem_id
    ):
        log.info("an answer came too late, because something changed")
        return
    run = ModelRun(
        submission_id=submission.id,
        rubric_id=rubric.id,
        problem_id=judgement.problem_id,
        round=number,
        judge=judge.name,
        model=judge.model,
        mode=get_core_settings().llm_mode,
        status=judgement.status,
        problem=judgement.problem,
        started_at=started,
        finished_at=datetime.now(UTC),
    )
    if judgement.answer:
        text = db.scalars(
            select(PackedFile.text).where(PackedFile.submission_id == submission.id)
        ).one()
        files, checks = packed_files(text), []
        for criterion, item in zip(rubric.criteria, judgement.answer.criteria, strict=True):
            parts: dict[str, list[dict[str, object]]] = {}
            for kind in ("strengths", "deductions"):
                parts[kind] = []
                for entry in item.model_dump(mode="json")[kind]:
                    entry["evidence"]["valid"] = is_valid(entry["evidence"], files)
                    checks.append(entry["evidence"]["valid"])
                    parts[kind].append(entry)
            run.scores.append(CriterionScore(criterion_id=criterion.id, score=item.score, **parts))
        run.total = judgement.answer.real_total
        run.overall_feedback = judgement.answer.overall_feedback
        run.confidence = judgement.answer.confidence
        run.evidence_total, run.evidence_valid = len(checks), sum(checks)
    db.add(run)


def evaluate_stage(make: sessionmaker[Session], job_id: int) -> None:
    begun = _begin(make, job_id)
    if begun is None:
        return
    submission_id, number, judges = begun
    with make() as db:
        hackathon_id = db.get_one(Job, job_id).hackathon_id
    problems: list[BaseException] = []
    with ThreadPoolExecutor(max_workers=2) as pool:
        waiting: set[Future[None]] = {
            pool.submit(_ask, make, judge, submission_id, hackathon_id, number) for judge in judges
        }
        while waiting:
            done, waiting = wait(waiting, timeout=10)
            problems += [error for f in done if (error := f.exception())]
            ALIVE.touch()  # Waiting for a judge is normal work.
    # One judge can fail while the answer of the other one is kept.
    serious = [p for p in problems if not isinstance(p, JudgeSetupError | gate.NotReleased)]
    if serious:
        raise serious[0]
    with make() as db:
        job, hackathon = locked(db, job_id)
        submission = db.get_one(Submission, submission_id, with_for_update=True)
        refused = next((p for p in problems if isinstance(p, JudgeSetupError)), None)
        if refused:
            _pause(db, job, hackathon, evaluation.JUDGE_SETUP, str(refused))
        elif (
            submission.status == SubmissionStatus.EVALUATING
            and len(_runs(db, submission.id, number)) == 2
        ):
            move(submission, SubmissionStatus.VERIFYING)
            jobs.finish(db, job)
            jobs.add(db, JobKind.VERIFY, hackathon.id, submission.id).round = number
        else:
            if submission.status == SubmissionStatus.EVALUATING:
                move(submission, SubmissionStatus.QUEUED)
            jobs.finish(db, job, "Something changed meanwhile")
            db.flush()
            evaluation.queue(db, hackathon)
        db.commit()


def _marks(db: Session, run: ModelRun) -> Marks:
    """The total is always added up again from the marks of the criteria."""
    total = db.scalar(select(func.sum(CriterionScore.score)).where(CriterionScore.run_id == run.id))
    usable = run.status == RunStatus.OK
    return Marks(
        RunStatus(run.status), total if usable else None, run.evidence_valid, run.evidence_total
    )


def verify_stage(make: sessionmaker[Session], job_id: int) -> None:
    with make() as db:
        job, hackathon = locked(db, job_id)
        submission = db.get_one(Submission, job.submission_id, with_for_update=True)
        if submission.status != SubmissionStatus.VERIFYING:
            jobs.finish(db, job, "Not needed any more")
            db.commit()
            return
        number = job.round or 1
        runs = _runs(db, submission.id, number)
        a, b = runs["A"], runs["B"]
        if (a.rubric_id, a.problem_id) != (b.rubric_id, b.problem_id):
            raise RuntimeError("the judges used different versions")
        marks_a, marks_b = _marks(db, a), _marks(db, b)
        rules = hackathon.evaluation_setup or {}
        result = decide(
            number, marks_a, marks_b, submission.flags, rules.get("reevaluation_round", True)
        )
        check = Verification(
            submission_id=submission.id,
            rubric_id=a.rubric_id,
            problem_id=a.problem_id,
            round=number,
            run_a=a.id,
            run_b=b.id,
            total_a=marks_a.total,
            total_b=marks_b.total,
            gap=result.gap,
            outcome=result.outcome,
            reasons=list(result.reasons),
            final_score=result.final_score,
        )
        db.add(check)
        if result.outcome == Outcome.ROUND_2:
            move(submission, SubmissionStatus.EVALUATING)
            jobs.add(db, JobKind.EVALUATE, hackathon.id, submission.id).round = 2
        else:
            final = result.outcome == Outcome.FINAL
            move(
                submission,
                SubmissionStatus.AUTO_FINALISED if final else SubmissionStatus.NEEDS_REVIEW,
            )
            audit.record(
                db,
                audit.Actor(),
                "PROJECT_AUTO_FINALISED" if final else "PROJECT_NEEDS_REVIEW",
                "submission",
                submission.id,
                hackathon_id=hackathon.id,
                after={
                    "round": number,
                    "score": str(result.final_score) if final else None,
                    "reasons": list(result.reasons),
                    "rubric_version": db.get_one(Rubric, a.rubric_id).version,
                },
            )
            if hackathon.is_calibration:
                calibration.record(db, hackathon, check, get_core_settings())
        jobs.finish(db, job, result.outcome.value)
        db.commit()
