# Hackathon Evaluation

Scores hackathon projects for Calibo with two independent AI judges, fixed rules and human review.

**Status: Phase 1 of 6.** Sign-in, roles, audit log, security controls and the design preview work. Hackathons, uploads, judging and reviews come in later phases. See [PROGRESS.md](PROGRESS.md).

## Start it on your computer

You need Docker Desktop, running.

1. Create `.env` with random passwords (it does not show or overwrite them): `./scripts/create-env.sh`
2. Build and start: `docker compose up -d --build --wait`
3. Create the first Admin. It asks for the password: `docker compose exec api python -m app.cli create-admin`
4. Open <http://localhost:8088> and sign in. The design preview is at <http://localhost:8088/preview>.

Safari does not keep secure cookies on `http://localhost`. Use Chrome, Edge or Firefox, or set `COOKIE_SECURE=false` in `.env` for local use only.

Stop with `docker compose down`. Your data stays. Adding `-v` deletes the database.

## Settings

All settings are in `.env`; [.env.example](.env.example) explains each one. The app refuses to start if a value is missing, weak or still a placeholder. The browser never receives any of them.

## Roles

| Role | Can do |
|---|---|
| Admin | Everything, including accounts and the audit log |
| Reviewer | View and review projects, only in assigned hackathons |
| Viewer | Read-only, only in assigned hackathons |

There is no sign-up. Admins create accounts with a temporary password that must be changed at first sign-in.

## Production

Set `APP_ENV=production`, `CORS_ORIGINS=https://your-domain` and `TLS_CERT_DIR` in `.env`, then:

    docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build --wait

HTTP is redirected to HTTPS. API docs, source maps and the design preview are left out.

## Checks

| What | Command |
|---|---|
| Backend tests on a throwaway PostgreSQL | `./scripts/test-backend.sh` |
| Frontend tests | `cd frontend && npm ci && npm test` |
| Whole app: browser, accessibility, sign-in and outside security checks. Uses a temporary copy with its own user and database, and deletes it afterwards | `cd frontend && npx playwright install chromium`, then `./scripts/test-app.sh` |
| Outside security checks on a running copy (uses up the login limit for a minute) | `./scripts/smoke-test.sh http://localhost:8088` |
| Secret scan of all Git history | `./scripts/scan-secrets.sh history` |

For backend tests, first run `cd backend && python3.13 -m venv .venv && .venv/bin/pip install --require-hashes -r requirements-dev.txt`.

Turn on the secret scan before each commit, once per copy: `git config core.hooksPath .githooks`

## Replace a leaked key

1. Replace it at its source first. Removing it from Git is not enough.
2. `JWT_SECRET`: put a new value in `.env` and run `docker compose up -d api`. Everyone has to sign in again.
3. Database passwords: change the role's password in PostgreSQL (`ALTER ROLE calibo_app PASSWORD ...`), update `.env`, then run `docker compose up -d`. Changing only `.env` does not change the database.
