from fastapi import APIRouter

from app.api.deps import AdminUser, Db
from app.core.config import get_settings
from app.schemas.overview import DayUsage, HackathonUsage, JudgeUsage, UsageLimit, UsageOut
from app.schemas.results import JudgeOut
from app.services import evaluation, usage

router = APIRouter(prefix="/usage", tags=["usage"])
DAYS = 30


@router.get("")
def get_usage(_: AdminUser, db: Db) -> UsageOut:
    """Tokens, time and cost of all requests to the judges, also of failed ones."""
    settings = get_settings()
    judges = usage.by_judge(db)
    hackathons = [
        HackathonUsage(
            id=h.id,
            name=h.name,
            is_calibration=h.is_calibration,
            calls=h.calls,
            failed=h.failed,
            input_tokens=h.input_tokens,
            output_tokens=h.output_tokens,
            cost=h.cost,
            max_budget_usd=h.max_budget_usd,
            warning=usage.near(h.cost, h.max_budget_usd),
            paused=h.evaluation_paused,
        )
        for h in usage.by_hackathon(db)
    ]
    limits = [found for judge in settings.judges for found in evaluation.limits(db, judge)]
    return UsageOut(
        mode=settings.llm_mode,
        judges_now=[JudgeOut(judge=j.name, model=j.model) for j in settings.judges],
        calls=sum(j.calls for j in judges),
        tokens=sum(j.input_tokens + j.output_tokens for j in judges),
        cost=float(sum(j.cost for j in judges)),
        judges=[JudgeUsage.model_validate(j) for j in judges],
        hackathons=hackathons,
        days=[DayUsage.model_validate(d) for d in usage.by_day(db, DAYS)],
        limits=[
            UsageLimit(
                judge=f.judge, window=f.window, used=f.used, limit=f.limit,
                warning=usage.near(f.used, f.limit),
            )
            for f in limits
        ],
    )  # fmt: skip
