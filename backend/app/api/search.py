"""The search in the top bar: names of hackathons and teams that this person may see."""

from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import func, select

from app.api.deps import CurrentUser, Db
from app.api.submissions import one_per_team, team_key, with_jobs
from app.models import Hackathon, HackathonMember, JobState, Role, Submission, SubmissionStatus
from app.schemas.overview import FoundHackathon, FoundTeam, SearchOut
from app.services.results import PUBLIC_STATUS, WORKING, ShownStatus

router = APIRouter(prefix="/search", tags=["search"])
SHOWN = 8


@router.get("")
def search(
    identity: CurrentUser, db: Db, q: Annotated[str, Query(min_length=1, max_length=120)]
) -> SearchOut:
    words = team_key(q)
    if not words:
        return SearchOut(hackathons=[], hackathons_total=0, teams=[], teams_total=0)
    # Everything below starts from the hackathons of this person. An Admin sees every one.
    mine = select(Hackathon.id)
    if identity.user.role != Role.ADMIN:
        mine = mine.join(HackathonMember).where(
            HackathonMember.user_id == identity.user.id, Hackathon.is_calibration.is_(False)
        )
    name = func.lower(Hackathon.name)
    named = (Hackathon.id.in_(mine), name.contains(words, autoescape=True))
    # Names that begin with the words come first.
    hackathons = db.scalars(
        select(Hackathon)
        .where(*named)
        .order_by(name.startswith(words, autoescape=True).desc(), name)
        .limit(SHOWN)
    ).all()
    key = Submission.team_key
    found = (Submission.hackathon_id.in_(mine), key.contains(words, autoescape=True))
    rows = db.execute(
        select(Submission, Hackathon.name)
        .join(Hackathon, Hackathon.id == Submission.hackathon_id)
        .where(*found, one_per_team())
        .order_by(key.startswith(words, autoescape=True).desc(), key, name, Submission.id)
        .limit(SHOWN)
    ).all()
    failed = set()
    if identity.user.role != Role.VIEWER:
        items = with_jobs(db, [row for row, _ in rows])
        failed = {i.id for i in items if i.job_state == JobState.FAILED}

    def shown(row: Submission) -> ShownStatus:
        if identity.user.role == Role.VIEWER:
            return PUBLIC_STATUS.get(SubmissionStatus(row.status), ShownStatus(row.status))
        broken = row.id in failed and row.status in WORKING
        return ShownStatus.FAILED if broken else ShownStatus(row.status)

    return SearchOut(
        hackathons=[FoundHackathon.model_validate(h) for h in hackathons],
        hackathons_total=db.scalar(select(func.count(Hackathon.id)).where(*named)) or 0,
        teams=[
            FoundTeam(
                id=row.id,
                team_name=row.team_name,
                hackathon_id=row.hackathon_id,
                hackathon_name=hackathon,
                status=shown(row),
            )
            for row, hackathon in rows
        ],
        teams_total=db.scalar(select(func.count(Submission.id)).where(*found, one_per_team())) or 0,
    )
