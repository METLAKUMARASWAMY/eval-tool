#!/bin/bash
# Runs once, when the database volume is first created.
# calibo_owner: owns the tables and runs migrations. calibo_app: used by the app, minimum rights.
set -euo pipefail
: "${MIGRATION_DB_PASSWORD:?is not set}" "${APP_DB_PASSWORD:?is not set}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner_pw="$MIGRATION_DB_PASSWORD" -v app_pw="$APP_DB_PASSWORD" -v db="$POSTGRES_DB" <<'SQL'
CREATE ROLE calibo_owner LOGIN PASSWORD :'owner_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE calibo_app   LOGIN PASSWORD :'app_pw'   NOSUPERUSER NOCREATEDB NOCREATEROLE;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO calibo_owner, calibo_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO calibo_owner;
GRANT USAGE ON SCHEMA public TO calibo_app;
SQL
