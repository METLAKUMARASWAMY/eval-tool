"""Usage: python -m app.worker"""

import logging
import signal
import sys
import threading

from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from app.core.config import ConfigError, get_worker_settings
from app.core.database import get_engine, session_factory
from app.packer.pack import TOKENIZERS
from app.services import jobs
from app.worker import reader
from app.worker.alive import ALIVE
from app.worker.stages import run_one

log = logging.getLogger("app.worker")
_ONLY_WORKER = 4_201_979
stop = threading.Event()


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    try:
        settings = get_worker_settings()
    except ConfigError as error:
        sys.stderr.write(f"{error}\n")
        return 1
    try:
        for name in TOKENIZERS:
            (settings.tokenizer_dir / name).open("rb").close()
    except OSError as error:
        # Without them every project would fail, so do not start at all.
        log.error("cannot read the tokenizer files: %s", error)
        return 1
    for signal_name in (signal.SIGTERM, signal.SIGINT):
        signal.signal(signal_name, lambda *_: stop.set())

    # One worker only. The lock is released by PostgreSQL when this connection ends.
    with get_engine().connect().execution_options(isolation_level="AUTOCOMMIT") as guard:
        while not guard.scalar(text("SELECT pg_try_advisory_lock(:key)"), {"key": _ONLY_WORKER}):
            log.info("another worker is running, waiting")
            if stop.wait(5):
                return 0
        with session_factory()() as db:
            left = jobs.recover(db, settings.job_attempts)
            db.commit()
        reader.recover(session_factory())
        threading.Thread(target=reader.run, args=(session_factory(), stop), daemon=True).start()
        log.info("worker started, %s interrupted jobs", left)
        while not stop.is_set():
            ALIVE.touch()
            try:
                guard.execute(text("SELECT 1"))
                busy = run_one(session_factory())
            except OperationalError:
                # Without the lock connection another worker could start. Restart cleanly.
                log.error("lost the database connection")
                return 1
            if not busy:
                stop.wait(1)
    log.info("worker stopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
