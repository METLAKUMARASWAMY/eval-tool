"""What the judges used, added up from one row for each request."""

from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, Date, cast, func, select
from sqlalchemy.orm import Session

from app.models import Hackathon, LlmUsage

# Warn when this part of a budget or of a provider limit is used.
WARN_AT = Decimal("0.8")


def near(used: Decimal | int, limit: Decimal | int | None) -> bool:
    return bool(limit) and used >= WARN_AT * limit  # type: ignore[operator]


def _sums() -> tuple[ColumnElement[Any], ...]:
    return (
        func.count().label("calls"),
        func.count().filter(LlmUsage.result != "OK").label("failed"),
        func.coalesce(func.sum(LlmUsage.input_tokens), 0).label("input_tokens"),
        func.coalesce(func.sum(LlmUsage.output_tokens), 0).label("output_tokens"),
        func.coalesce(func.sum(LlmUsage.cost_usd), 0).label("cost"),
    )


def by_judge(db: Session, hackathon_id: UUID | None = None) -> list[Any]:
    query = select(
        LlmUsage.judge, LlmUsage.model, LlmUsage.mode, *_sums(),
        func.avg(LlmUsage.milliseconds).label("milliseconds"),
    )  # fmt: skip
    if hackathon_id:
        query = query.where(LlmUsage.hackathon_id == hackathon_id)
    keys = (LlmUsage.judge, LlmUsage.model, LlmUsage.mode)
    return list(db.execute(query.group_by(*keys).order_by(*keys)))


def by_hackathon(db: Session) -> list[Any]:
    used = select(LlmUsage.hackathon_id, *_sums()).group_by(LlmUsage.hackathon_id).subquery()
    return list(
        db.execute(
            select(
                Hackathon.id, Hackathon.name, Hackathon.is_calibration, Hackathon.max_budget_usd,
                Hackathon.evaluation_paused, used,
            )
            .join(used, used.c.hackathon_id == Hackathon.id)
            .order_by(used.c.cost.desc(), Hackathon.name)
        )
    )  # fmt: skip


def by_day(db: Session, days: int) -> list[Any]:
    """The last days with any use, oldest first."""
    day = cast(func.timezone("UTC", LlmUsage.at), Date).label("day")
    query = select(day, LlmUsage.judge, *_sums()).group_by(day, LlmUsage.judge)
    since = func.timezone("UTC", func.now()) - func.make_interval(0, 0, 0, days - 1)
    return list(db.execute(query.having(day >= cast(since, Date)).order_by(day, LlmUsage.judge)))
