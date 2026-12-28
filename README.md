# Hackathon Evaluation

Scores hackathon projects for Calibo with two independent AI judges, fixed rules and human review.

**Status:** all functions work and are tested. The judges are played by a fake server on your computer: no real LLM is called and no code is sent anywhere. Results from the fake server can never be published. [REAL_LLM_CHECKLIST.md](REAL_LLM_CHECKLIST.md) lists what is needed for real judges. [SECURITY_AUDIT.md](SECURITY_AUDIT.md) has the security checks and the remaining risks, [PROGRESS.md](PROGRESS.md) all decisions and what is not tested yet.

## Start it on your computer

You need Docker (Docker Desktop on a Mac or PC), running, with at least 6 GB of free disk space and 4 GB of memory. The scripts need `bash`; on Windows use WSL.

1. Create `.env` with random passwords (it does not show or overwrite them): `./scripts/create-env.sh`
2. Build and start: `docker compose up -d --build --wait`
3. Create the first Admin. It asks for the password: `docker compose exec api python -m app.cli create-admin`
4. Open <http://localhost:8088> and sign in. The design preview is at <http://localhost:8088/preview>.

Safari does not keep secure cookies on `http://localhost`. Use Chrome, Edge or Firefox, or set `COOKIE_SECURE=false` in `.env` for local use only.

Stop with `docker compose down`. Your data stays. Adding `-v` deletes the database and all uploaded files.

The first build downloads the judges' public tokenizer files (39 MB) and open fonts for the PDF reports. Both have fixed versions and are checked by hash. No key is needed.

**Try it:** [samples/README.md](samples/README.md) has small ZIP files and simple steps. Or run `./scripts/add-demo.sh`: it adds two hackathons with different rubrics. "DEMO - sample data" has every kind of result. "DEMO 2 - another rubric" shows a rubric that changed after the start. It works only with the fake judges and never in production.

## Settings

All settings are in `.env`. The app refuses to start if a value is missing, weak or still a placeholder. After a change run `docker compose up -d`. Admins see the values that matter on the **Settings** page, but never a password or key. The page cannot change anything.

| Variable | What it does | Value from `create-env.sh` |
|---|---|---|
| `APP_ENV` | `development` or `production` | `development` |
| `POSTGRES_PASSWORD` | Password of the database administrator | random |
| `MIGRATION_DB_PASSWORD` | Password of the database user that creates the tables | random |
| `APP_DB_PASSWORD` | Password of the database user of the app. It has the fewest rights | random |
| `JWT_SECRET` | Signs the sign-in cookies. At least 32 characters | random |
| `CORS_ORIGINS` | The exact address people type in the browser | `http://localhost:8088` |
| `WEB_PORT` | The port on your computer. Change `CORS_ORIGINS` too | `8088` |
| `COOKIE_SECURE` | Must be `true` in production | `true` |
| `DESIGN_PREVIEW` | `1` adds the design preview with sample data. Never in production | `1` |
| `RATE_LIMIT_LOGIN_PER_MINUTE` | Sign-in tries for one address and for one email | `5` |
| `RATE_LIMIT_API_PER_MINUTE` | Other requests for one address and for one person | `100` |
| `RATE_LIMIT_UPLOAD_PER_HOUR` | Team ZIPs and problem statement files for one Admin | `300` |
| `REEVALUATION_ROUND` | `false` leaves out the second round | `true` |
| `PROBLEM_TOKEN_LIMIT` | Longest problem statement | `8000` |
| `PROBLEM_FILE_MB`, `PROBLEM_MAX_PAGES`, `PROBLEM_MAX_FILES` | Limits for files of a problem statement | `20`, `200`, `20` |
| `COMPOSE_FILE`, `TLS_CERT_DIR`, `HTTP_PORT`, `HTTPS_PORT` | Production only, see below | not set |

## How a project moves

0. An Admin writes the problem statement, or reads it from PDF, DOCX, TXT, MD, CSV or ZIP files, and confirms the text. Both judges get exactly this text.
1. An Admin uploads one ZIP for each team. An unsafe ZIP is refused at once. Nothing in a ZIP is ever run.
2. The worker packs each project into one text file. It leaves out libraries, secrets and generated files.
3. The Admin closes submissions. Only then are all projects compared with each other.
4. Matching teams go on hold. An Admin clears or disqualifies each team separately, with a written reason.
5. The Admin sees the estimated cost and starts the evaluation. Held and disqualified projects are never sent to a judge.
6. Both judges mark each project alone, without knowing about each other. Fixed rules then decide, without AI:

| Judges are | Result |
|---|---|
| 5 marks apart or less | The higher score is final. Never the average |
| More than 5 apart in round 1 | Both mark the project once more. Only round 2 counts then |
| Still more than 5 apart | A person decides |
| One judge fails, quotes wrong code, or the project is flagged | A person decides |

7. A person reviews what the judges could not decide. The marks can be lower than, between or higher than those of the judges. Every changed mark needs a reason. A changed review keeps the old one.
8. When nothing is unfinished, on hold or waiting for a review, the Admin publishes. After that nothing can change.

Every project with a final score has a report on the screen, as TXT and as PDF. The full report is for Admins and assigned Reviewers. Admins can also download a version for the team, without the reviewer's name and internal notes. Examples are in [samples/reports](samples/reports).

If the problem statement changes after the start, all clean projects are evaluated again.

With `REEVALUATION_ROUND=false` in `.env`, there is no second round, and more than 5 marks apart goes straight to a person.  An evaluation that has started keeps its rules.

## Is it accurate?

Admins can check this on the **Calibration** page. Add at least 10 past projects with the scores that people gave. The app marks each one three times and shows how close it comes, also when it misses a target. Results from the fake server are labelled "Test mode, not real accuracy".

## Roles

| Role | Can do |
|---|---|
| Admin | Everything, including accounts and the audit log |
| Reviewer | View and review projects and download full reports, only in assigned hackathons |
| Viewer | See the dashboard, teams and statuses, and after publishing scores and the leaderboard, only in assigned hackathons |

There is no sign-up. Admins create accounts on the **Accounts** page with a temporary password that must be changed at first sign-in. Later everybody can change their own password in the account menu, at the top right.

## Production

1. Put `fullchain.pem` and `privkey.pem` of your domain in one folder. User 101 (the web server) must be able to read both files.
2. Run `./scripts/create-env.sh` and change these lines in `.env`:

       APP_ENV=production
       DESIGN_PREVIEW=0
       CORS_ORIGINS=https://your-domain
       TLS_CERT_DIR=/folder/with/both/files
       COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml

3. `docker compose up -d --build --wait`, then create the first Admin as in step 3 above.

`COMPOSE_FILE` makes every later command use production mode, also the backup and the restore. HTTP goes to HTTPS. API docs, source maps and the design preview are left out. Only the ports 80 and 443 are open; `HTTP_PORT` and `HTTPS_PORT` change them. After a new certificate run `docker compose restart web`.

**Security updates:** about once a month, and at once after news about a serious problem, make a backup and run `docker compose build --pull --no-cache`, then `docker compose up -d --wait`.

## Backup and restore

    ./scripts/backup.sh

saves the database and all uploaded files in `backups/<date and time>`, with checksums. Nobody has to stop working. Run it every day, and copy the folder to another computer.

    ./scripts/restore.sh backups/<date and time>

replaces **everything** in the app with that backup. It checks the backup first, asks, and makes a safety copy of the present state. The app must be set up and running. It can be a new, empty copy on another server, with other passwords.

- A backup does not hold `.env`. Keep a copy of `.env` in another safe place, for example a password manager.
- A backup holds all accounts and everything the teams uploaded. Keep it as safe as the server.
- The app deletes the code of the teams 90 days after publishing. **Older backups still have it.** Delete them too.
- Try a restore on another computer from time to time. `./scripts/test-production.sh` does the same with made-up data.

## Checks

| What | Command |
|---|---|
| Backend tests on a throwaway PostgreSQL | `./scripts/test-backend.sh` |
| Frontend tests | `cd frontend && npm ci && npm test` |
| Whole app: browser, accessibility, sign-in and outside security checks. Uses a temporary copy with its own user and database, and deletes it afterwards | `cd frontend && npx playwright install chromium`, then `./scripts/test-app.sh` |
| The full walkthrough of docs/walkthrough/RESULTS.md, on a temporary copy at port 8090 | `./scripts/walkthrough.sh up`, then `test`, then `./scripts/walkthrough-report.py`, then `down` |
| Outside security checks on a running copy (uses up the login limit for a minute) | `./scripts/smoke-test.sh http://localhost:8088` |
| The same browser tests in the engines of Firefox and Safari | `cd frontend && npx playwright install firefox webkit`, then `E2E_BROWSER=firefox ./scripts/test-app.sh`, and with `webkit` |
| Production mode with https, and a backup that is restored after everything was deleted. Uses a temporary copy | `./scripts/test-production.sh` |
| The steps of "Start it on your computer", on an empty machine (Docker in Docker), with a backup and a restore | `./scripts/test-clean-setup.sh` |
| All security scanners, also for the images. They read the code without a network | `./scripts/security-scan.sh` |
| Similarity of partly copied and unrelated projects | `./scripts/measure-similarity.sh` |
| Secret scan of all Git history | `./scripts/scan-secrets.sh history` |

For backend tests, first run `cd backend && python3.13 -m venv .venv && .venv/bin/pip install --require-hashes --no-deps -r requirements-dev.txt`.

Turn on the secret scan before each commit, once per copy: `git config core.hooksPath .githooks`

## Licences of parts to know about

PDF reports use fpdf2 (LGPL 3.0, used unchanged) and the Inter and Noto fonts (SIL Open Font License).

## Replace a leaked key

Do this at once, also if you are not sure that somebody saw it. Deleting it from a file or from Git is not enough.

| What leaked | What to do |
|---|---|
| Key of an LLM provider | Delete the key on the website of the provider first. Make a new one, put it in `.env`, run `docker compose up -d` |
| `JWT_SECRET` | Put a new random value in `.env`, run `docker compose up -d`. Everybody has to sign in again |
| `APP_DB_PASSWORD` | `docker compose exec db psql -U postgres -c '\password calibo_app'` asks for the new password. Put the same one in `.env`, run `docker compose up -d` |
| `MIGRATION_DB_PASSWORD` | The same with `calibo_owner` |
| `POSTGRES_PASSWORD` | The same with `postgres` |
| Password of a person | An Admin gives a temporary password on the **Accounts** page. This also ends all sessions of that person |
| A backup | All of the above except the LLM key, and new passwords for all people |

A random value: `openssl rand -hex 24`. Use letters and digits only. Changing a database password only in `.env` does not work, because the database keeps the old one.

Then look at the **Audit log** for sign-ins and changes that nobody can explain, and run `./scripts/scan-secrets.sh history`.
