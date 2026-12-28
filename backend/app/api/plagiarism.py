from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query
from sqlalchemy import select
from sqlalchemy.orm import defer

from app.api.deps import AdminHackathon, Db
from app.api.submissions import decisions_for
from app.core.errors import not_found
from app.models import PackedFile, PlagiarismCheck, PlagiarismMatch, SimilarPair, Submission
from app.schemas.projects import (
    CheckOut,
    MatchCode,
    MatchOut,
    MatchSide,
    PlagiarismOut,
    Region,
    SimilarOut,
    SimilarSide,
)
from app.services.gate import open_matches
from app.services.plagiarism import SIMILAR_FROM, load_sources

router = APIRouter(prefix="/hackathons/{hackathon_id}/plagiarism", tags=["plagiarism"])


@router.get("")
def list_matches(hackathon: AdminHackathon, db: Db) -> PlagiarismOut:
    last = db.scalar(
        select(PlagiarismCheck)
        .where(PlagiarismCheck.hackathon_id == hackathon.id)
        .order_by(PlagiarismCheck.finished_at.desc())
        .limit(1)
    )
    matches = db.scalars(
        select(PlagiarismMatch)
        .options(defer(PlagiarismMatch.regions))
        .where(
            PlagiarismMatch.hackathon_id == hackathon.id, PlagiarismMatch.superseded_at.is_(None)
        )
        .order_by(PlagiarismMatch.similarity.desc(), PlagiarismMatch.id)
    ).all()
    ids = {m.submission_a for m in matches} | {m.submission_b for m in matches}
    sides = {
        s.id: MatchSide(
            id=s.id,
            team_name=s.team_name,
            version=s.version,
            is_kept=s.is_kept,
            file_name=s.file_name,
            status=s.status,
            uploaded_at=s.uploaded_at,
            open_match_ids=[m.id for m in open_matches(db, s.id)],
            decisions=decisions_for(db, s.id),
        )
        for s in db.scalars(select(Submission).where(Submission.id.in_(ids)))
    }
    # Every check finds these pairs again, so only the newest check counts.
    similar = (
        db.scalars(
            select(SimilarPair)
            .options(defer(SimilarPair.regions))
            .where(SimilarPair.check_id == last.id)
            .order_by(SimilarPair.similarity.desc(), SimilarPair.id)
        ).all()
        if last
        else []
    )
    return PlagiarismOut(
        last_check=CheckOut.model_validate(last) if last else None,
        matches=[
            MatchOut(
                id=m.id,
                reason=m.reason,
                similarity=float(m.similarity),
                created_at=m.created_at,
                a=sides[m.submission_a],
                b=sides[m.submission_b],
            )
            for m in matches
        ],
        similar=[
            SimilarOut(
                id=p.id,
                similarity=float(p.similarity),
                a=SimilarSide.model_validate(db.get_one(Submission, p.submission_a)),
                b=SimilarSide.model_validate(db.get_one(Submission, p.submission_b)),
            )
            for p in similar
        ],
        similar_from=SIMILAR_FROM,
    )


@router.get("/{match_id}/code")
def get_matching_code(
    match_id: UUID,
    hackathon: AdminHackathon,
    db: Db,
    region: Annotated[int, Query(ge=0, le=1000)] = 0,
) -> MatchCode:
    """The two files of one matching pair, with secrets already removed."""
    match: PlagiarismMatch | SimilarPair | None = db.scalar(
        select(PlagiarismMatch).where(
            PlagiarismMatch.id == match_id, PlagiarismMatch.hackathon_id == hackathon.id
        )
    ) or db.scalar(
        select(SimilarPair)
        .join(PlagiarismCheck, PlagiarismCheck.id == SimilarPair.check_id)
        .where(SimilarPair.id == match_id, PlagiarismCheck.hackathon_id == hackathon.id)
    )
    if match is None:
        raise not_found("match")
    if hackathon.files_deleted_at:
        return MatchCode(
            regions=[], code_a=[], code_b=[], files_deleted_at=hackathon.files_deleted_at
        )
    if not match.regions:
        return MatchCode(regions=[], code_a=[], code_b=[])
    if region >= len(match.regions):
        raise not_found("pair of files")
    chosen = match.regions[region]

    def lines(submission_id: UUID, path: str) -> list[str]:
        blob = db.scalar(
            select(PackedFile.sources).where(PackedFile.submission_id == submission_id)
        )
        text: str = load_sources(blob)[path]["text"] if blob else ""
        return text.split("\n")

    return MatchCode(
        regions=[Region.model_validate(r) for r in match.regions],
        code_a=lines(match.submission_a, chosen["file_a"]),
        code_b=lines(match.submission_b, chosen["file_b"]),
    )
