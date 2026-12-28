# Hackathon Evaluation

Scores hackathon projects for Calibo with two independent AI judges, fixed rules and human review.

**Status: Phase 5 of 6.** The dashboard, results, leaderboard, CSV export, usage, calibration and audit log work. Accounts, hackathons, rubrics, safe uploads, the queue, the check for copies, both judges, the scoring rules, reviews by people, reports and publishing work too. The judges are played by a fake server on your computer: no real LLM is called and no code is sent anywhere. Results from the fake server can never be published. [REAL_LLM_CHECKLIST.md](REAL_LLM_CHECKLIST.md) lists what is needed for real judges. The security audit and backups come in Phase 6. See [PROGRESS.md](PROGRESS.md).

## Start it on your computer

You need Docker Desktop, running.

1. Create `.env` with random passwords (it does not show or overwrite them): `./scripts/create-env.sh`
2. Build and start: `docker compose up -d --build --wait`
3. Create the first Admin. It asks for the password: `docker compose exec api python -m app.cli create-admin`
4. Open <http://localhost:8088> and sign in. The design preview is at <http://localhost:8088/preview>.

Safari does not keep secure cookies on `http://localhost`. Use Chrome, Edge or Firefox, or set `COOKIE_SECURE=false` in `.env` for local use only.

Stop with `docker compose down`. Your data stays. Adding `-v` deletes the database and all uploaded files.

The first build downloads the judges' public tokenizer files (39 MB) and open fonts for the PDF reports. Both have fixed versions and are checked by hash. No key is needed.

**Try it:** [samples/README.md](samples/README.md) has small ZIP files and simple steps. Or run `./scripts/add-demo.sh`: it adds the hackathon "DEMO - sample data" with every kind of result. It works only with the fake judges and never in production.

## Settings

All settings are in `.env`; [.env.example](.env.example) explains each one. The app refuses to start if a value is missing, weak or still a placeholder. Admins see the values that matter on the **Settings** page, but never a password or key. The page cannot change anything.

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

If the problem statement changes after the start, all clean projects are evaluated again. Its limits (`PROBLEM_...`) are in [.env.example](.env.example).

With `REEVALUATION_ROUND=false` in `.env`, there is no second round, and more than 5 marks apart goes straight to a person. Run `docker compose up -d` after changing it. An evaluation that has started keeps its rules.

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

Set `APP_ENV=production`, `CORS_ORIGINS=https://your-domain` and `TLS_CERT_DIR` in `.env`, then:

    docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build --wait

HTTP is redirected to HTTPS. API docs, source maps and the design preview are left out.

## Checks

| What | Command |
|---|---|
| Backend tests on a throwaway PostgreSQL | `./scripts/test-backend.sh` |
| Frontend tests | `cd frontend && npm ci && npm test` |
| Whole app: browser, accessibility, sign-in and outside security checks. Uses a temporary copy with its own user and database, and deletes it afterwards | `cd frontend && npx playwright install chromium`, then `./scripts/test-app.sh` |
| The full walkthrough of docs/walkthrough/RESULTS.md, on a temporary copy at port 8090 | `./scripts/walkthrough.sh up`, then `test`, then `./scripts/walkthrough-report.py`, then `down` |
| Outside security checks on a running copy (uses up the login limit for a minute) | `./scripts/smoke-test.sh http://localhost:8088` |
| Similarity of partly copied and unrelated projects | `./scripts/measure-similarity.sh` |
| Secret scan of all Git history | `./scripts/scan-secrets.sh history` |

For backend tests, first run `cd backend && python3.13 -m venv .venv && .venv/bin/pip install --require-hashes --no-deps -r requirements-dev.txt`.

Turn on the secret scan before each commit, once per copy: `git config core.hooksPath .githooks`

## Licences of parts to know about

PDF reports use fpdf2 (LGPL 3.0, used unchanged) and the Inter and Noto fonts (SIL Open Font License).

## Replace a leaked key

1. Replace it at its source first. Removing it from Git is not enough.
2. `JWT_SECRET`: put a new value in `.env` and run `docker compose up -d api`. Everyone has to sign in again.
3. Database passwords: change the role's password in PostgreSQL (`ALTER ROLE calibo_app PASSWORD ...`), update `.env`, then run `docker compose up -d`. Changing only `.env` does not change the database.
