from datetime import datetime
from typing import Annotated, Any
from uuid import UUID

from pydantic import AfterValidator, BaseModel, EmailStr, Field, SecretStr, StringConstraints

from app.models import HackathonStatus, Role
from app.schemas.common import Out, Strict

Name = Annotated[str, StringConstraints(min_length=1, max_length=120, pattern=r"^[^\x00-\x1f]+$")]
Email = Annotated[EmailStr, Field(max_length=254), AfterValidator(str.lower)]
Password = Annotated[SecretStr, Field(min_length=1, max_length=128)]


class LoginIn(Strict):
    email: Annotated[str, Field(min_length=3, max_length=254), AfterValidator(str.lower)]
    password: Password


class PasswordIn(Strict):
    current_password: Password
    new_password: Password


class MeOut(Out):
    id: UUID
    name: str
    email: str
    role: Role
    must_change_password: bool


class HackathonName(Out):
    id: UUID
    name: str


class UserOut(MeOut):
    is_active: bool
    created_at: datetime
    # Empty for Admins, who can open every hackathon.
    hackathons: list[HackathonName] = Field(default_factory=list)


class UserCreate(Strict):
    name: Name
    email: Email
    role: Role
    temporary_password: Password


class UserUpdate(Strict):
    name: Name | None = None
    role: Role | None = None
    is_active: bool | None = None
    temporary_password: Password | None = None


class HackathonOut(Out):
    id: UUID
    name: str
    status: HackathonStatus
    created_at: datetime
    published_at: datetime | None


class HackathonDetail(HackathonOut):
    problem_statement: str
    is_calibration: bool


class AuditOut(Out):
    id: int
    at: datetime
    actor_id: UUID | None
    actor_name: str | None = None
    action: str
    entity: str
    entity_id: str | None
    hackathon_id: UUID | None
    hackathon_name: str | None = None
    before: dict[str, Any] | None
    after: dict[str, Any] | None
    reason: str | None


class AuditProblem(Out):
    # CHANGED, GAP or END
    kind: str
    entry_id: int


class AuditCheck(BaseModel):
    intact: bool
    entries: int
    problems: list[AuditProblem]
    last_hash: str
    note_matches: bool | None
