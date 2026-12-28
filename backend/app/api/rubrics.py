from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import (
    AdminHackathon,
    AdminUser,
    CurrentUser,
    Db,
    MemberHackathon,
    lock_hackathon,
)
from app.core.config import get_settings
from app.core.errors import AppError, not_found
from app.models import Hackathon, HackathonStatus, Role, Rubric, RubricCriterion, RubricStatus
from app.schemas.projects import CriterionOut, RubricActivate, RubricCreate, RubricIn, RubricOut
from app.services import audit, calibration, evaluation

router = APIRouter(prefix="/hackathons/{hackathon_id}/rubrics", tags=["rubrics"])

_GUIDES = {
    "name": "a name",
    "description": "a description",
    "low": "a guide for low marks",
    "medium": "a guide for medium marks",
    "high": "a guide for high marks",
}


def _marks(value: Decimal) -> str:
    return f"{value:f}".removesuffix(".0")


def problems(criteria: list[RubricCriterion]) -> list[str]:
    """Everything that stops this rubric from being activated."""
    if not criteria:
        return ["Add at least one criterion."]
    found = []
    total = sum((Decimal(c.max_marks) for c in criteria), Decimal(0))
    if total != 100:
        found.append(f"The marks add up to {_marks(total)}. They must total 100.")
    names: set[str] = set()
    for number, criterion in enumerate(criteria, 1):
        label = criterion.name or f"Criterion {number}"
        missing = [text for field, text in _GUIDES.items() if not getattr(criterion, field)]
        if missing:
            found.append(f"{label} needs {', '.join(missing)}.")
        if criterion.name and criterion.name.casefold() in names:
            found.append(f"Two criteria have the name {criterion.name}.")
        names.add(criterion.name.casefold())
    return found


def _out(rubric: Rubric) -> RubricOut:
    return RubricOut(
        id=rubric.id,
        version=rubric.version,
        status=RubricStatus(rubric.status),
        created_at=rubric.created_at,
        updated_at=rubric.updated_at,
        used=rubric.used_at is not None,
        total=float(sum((Decimal(c.max_marks) for c in rubric.criteria), Decimal(0))),
        problems=problems(rubric.criteria),
        criteria=[CriterionOut.model_validate(c) for c in rubric.criteria],
    )


def _snapshot(rubric: Rubric) -> dict[str, Any]:
    fields = ("name", "description", "low", "medium", "high")
    return {
        "version": rubric.version,
        "status": rubric.status,
        "criteria": [
            {**{f: getattr(c, f) for f in fields}, "max_marks": _marks(Decimal(c.max_marks))}
            for c in rubric.criteria
        ],
    }


def _record(
    db: Session,
    admin: AdminUser,
    action: str,
    rubric: Rubric,
    before: dict[str, Any] | None,
    after: dict[str, Any] | None,
    reason: str | None = None,
) -> None:
    audit.record(
        db,
        admin.actor,
        action,
        "rubric",
        rubric.id,
        hackathon_id=rubric.hackathon_id,
        before=before,
        after=after,
        reason=reason,
    )


def _editable(db: Session, hackathon: Hackathon) -> None:
    lock_hackathon(db, hackathon)
    if hackathon.status == HackathonStatus.PUBLISHED:
        raise AppError(409, "PUBLISHED", "The results are published, so the rubric cannot change.")


def rubric_to_change(rubric_id: UUID, hackathon: AdminHackathon, db: Db) -> Rubric:
    _editable(db, hackathon)
    calibration.not_running(db, hackathon)
    rubric = db.scalar(
        select(Rubric).where(Rubric.id == rubric_id, Rubric.hackathon_id == hackathon.id)
    )
    if rubric is None:
        raise not_found("rubric")
    return rubric


ChangeRubric = Annotated[Rubric, Depends(rubric_to_change)]


@router.get("")
def list_rubrics(hackathon: MemberHackathon, identity: CurrentUser, db: Db) -> list[RubricOut]:
    """Newest version first. Only Admins see drafts."""
    query = select(Rubric).where(Rubric.hackathon_id == hackathon.id)
    if identity.user.role != Role.ADMIN:
        query = query.where(Rubric.status != RubricStatus.DRAFT)
    return [_out(r) for r in db.scalars(query.order_by(Rubric.version.desc()))]


@router.post("", status_code=201)
def create_rubric(
    body: RubricCreate, hackathon: AdminHackathon, admin: AdminUser, db: Db
) -> RubricOut:
    _editable(db, hackathon)
    source = db.get(Rubric, body.copy_from) if body.copy_from else None
    if body.copy_from and source is None:
        raise not_found("rubric")
    last = db.scalar(select(func.max(Rubric.version)).where(Rubric.hackathon_id == hackathon.id))
    fields = ("position", "name", "description", "max_marks", "low", "medium", "high")
    rubric = Rubric(
        hackathon_id=hackathon.id,
        version=(last or 0) + 1,
        status=RubricStatus.DRAFT,
        created_by=admin.user.id,
        criteria=[
            RubricCriterion(**{f: getattr(c, f) for f in fields})
            for c in (source.criteria if source else [])
        ],
    )
    db.add(rubric)
    db.flush()
    after = _snapshot(rubric)
    if source:
        after["copied_from"] = str(source.id)
    _record(db, admin, "RUBRIC_CREATED", rubric, None, after)
    db.commit()
    db.refresh(rubric)
    return _out(rubric)


@router.put("/{rubric_id}")
def save_rubric(body: RubricIn, rubric: ChangeRubric, admin: AdminUser, db: Db) -> RubricOut:
    if rubric.used_at or rubric.status == RubricStatus.ARCHIVED:
        raise AppError(
            409, "RUBRIC_LOCKED", "This version cannot change. Create a new version from it."
        )
    before = _snapshot(rubric)
    criteria = [
        RubricCriterion(position=position, **item.model_dump())
        for position, item in enumerate(body.criteria)
    ]
    if rubric.status == RubricStatus.ACTIVE and (found := problems(criteria)):
        raise AppError(
            409, "RUBRIC_INCOMPLETE", "The active rubric must stay complete. " + " ".join(found)
        )
    rubric.criteria = criteria
    rubric.updated_at = datetime.now(UTC)
    db.flush()
    _record(db, admin, "RUBRIC_CHANGED", rubric, before, _snapshot(rubric))
    db.commit()
    return _out(rubric)


@router.post("/{rubric_id}/activate")
def activate_rubric(
    rubric: ChangeRubric,
    hackathon: AdminHackathon,
    admin: AdminUser,
    db: Db,
    body: RubricActivate | None = None,
) -> RubricOut:
    if rubric.status == RubricStatus.ACTIVE:
        raise AppError(409, "ALREADY_ACTIVE", "This rubric is already active.")
    if found := problems(rubric.criteria):
        raise AppError(409, "RUBRIC_INCOMPLETE", " ".join(found))
    others = db.scalars(select(Rubric).where(Rubric.hackathon_id == rubric.hackathon_id)).all()
    settings, reason = get_settings(), body.reason if body else None
    again = evaluation.other_rubric_used(db, hackathon.id, rubric.id)
    if again:
        # Rubric versions are never mixed, so every project has to be evaluated again.
        plan = evaluation.estimate(db, hackathon, settings, again=True)
        if body is None or reason is None:
            raise AppError(
                409,
                "CONFIRM_REEVALUATION",
                f"Projects to evaluate again: {plan.projects}. Confirm this and give a reason.",
            )
        if body.projects != plan.projects:
            raise AppError(
                409, "PLAN_CHANGED", "The number of projects changed. Look at the numbers again."
            )
    for other in others:
        if other.status == RubricStatus.ACTIVE:
            old = _snapshot(other)
            other.status = RubricStatus.ARCHIVED
            db.flush()
            _record(db, admin, "RUBRIC_ARCHIVED", other, old, _snapshot(other))
    before = _snapshot(rubric)
    rubric.status = RubricStatus.ACTIVE
    after = _snapshot(rubric)
    if again:
        after["projects_evaluated_again"] = evaluation.restart(db, hackathon, settings)
    if hackathon.evaluation_started_at:
        rubric.used_at = rubric.used_at or datetime.now(UTC)
        db.flush()
        evaluation.queue(db, hackathon)
    _record(db, admin, "RUBRIC_ACTIVATED", rubric, before, after, reason)
    db.commit()
    return _out(rubric)


@router.post("/{rubric_id}/archive")
def archive_rubric(rubric: ChangeRubric, admin: AdminUser, db: Db) -> RubricOut:
    if rubric.status != RubricStatus.ACTIVE:
        raise AppError(409, "NOT_ACTIVE", "Only the active rubric can be archived.")
    before = _snapshot(rubric)
    rubric.status = RubricStatus.ARCHIVED
    _record(db, admin, "RUBRIC_ARCHIVED", rubric, before, _snapshot(rubric))
    db.commit()
    return _out(rubric)


@router.delete("/{rubric_id}", status_code=204)
def delete_rubric(rubric: ChangeRubric, admin: AdminUser, db: Db) -> None:
    """The audit log keeps the full content."""
    if rubric.used_at:
        raise AppError(
            409,
            "RUBRIC_USED",
            "This rubric was used for marking, so it can only be archived.",
        )
    _record(db, admin, "RUBRIC_DELETED", rubric, _snapshot(rubric), None)
    db.delete(rubric)
    db.commit()
