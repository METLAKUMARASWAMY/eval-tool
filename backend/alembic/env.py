"""Migrations use their own database user, set in MIGRATION_DATABASE_URL."""

import os

from alembic import context
from sqlalchemy import create_engine

import app.models  # noqa: F401  (registers the tables)
from app.core.database import Base

url = os.environ.get("MIGRATION_DATABASE_URL")
if not url:
    raise SystemExit("MIGRATION_DATABASE_URL is not set")
if context.is_offline_mode():
    raise SystemExit("Offline migrations are not supported")

with create_engine(url, hide_parameters=True).connect() as connection:
    context.configure(connection=connection, target_metadata=Base.metadata, compare_type=True)
    with context.begin_transaction():
        context.run_migrations()
