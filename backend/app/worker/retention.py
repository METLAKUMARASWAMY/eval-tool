"""Deletes the ZIP files and the code of all projects 90 days after publishing.

Scores, reasons, short quotes and reports stay. Problem statements and starter code stay too,
because the organisers wrote them.
"""

import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_core_settings
from app.models import Hackathon, HackathonStatus, PackedFile, Submission
from app.services import audit
from app.services.publishing import KEEP_FILES_DAYS

log = logging.getLogger("app.worker")


def delete_old_code(make: sessionmaker[Session]) -> int:
    """Returns the number of hackathons. Safe to repeat: a stop in between is finished later."""
    done = 0
    while True:
        with make() as db:
            hackathon = db.scalar(
                select(Hackathon)
                .where(
                    Hackathon.status == HackathonStatus.PUBLISHED,
                    Hackathon.published_at <= datetime.now(UTC) - timedelta(days=KEEP_FILES_DAYS),
                    Hackathon.files_deleted_at.is_(None),
                )
                .order_by(Hackathon.published_at)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
            if hackathon is None:
                return done
            own = select(Submission.id).where(Submission.hackathon_id == hackathon.id)
            names = db.scalars(
                select(Submission.stored_name).where(Submission.hackathon_id == hackathon.id)
            ).all()
            folder = get_core_settings().data_dir / "uploads"
            try:
                # The files go first. If this stops here, the database still knows their names.
                for name in names:
                    (folder / name).unlink(missing_ok=True)
            except OSError:
                log.exception("could not delete old project files, trying again later")
                return done
            db.execute(delete(PackedFile).where(PackedFile.submission_id.in_(own)))
            hackathon.files_deleted_at = datetime.now(UTC)
            audit.record(
                db,
                audit.Actor(),
                "PROJECT_FILES_DELETED",
                "hackathon",
                hackathon.id,
                hackathon_id=hackathon.id,
                after={"projects": len(names), "days_after_publishing": KEEP_FILES_DAYS},
            )
            db.commit()
            done += 1
