# The app compared with MASTER_PROMPT.md

Made on 28 December 2026, section by section. Letters with numbers are checks in [walkthrough/RESULTS.md](walkthrough/RESULTS.md); that file says when each one ran and whether it passed.

**Done** means built and tested here, with the fake judges. **Partly** means that something in the plan is missing, different or could not be tested. **Not done** means that it does not exist.

## Not done, partly done or different

| Section | The plan | State | What is there instead | Who decides |
|---|---|---|---|---|
| 2 | TanStack Table | **Not done** | Our own tables. The server sorts, filters and splits them into pages, so the library would do little | Owner: accept, or have it built in |
| 2 | shadcn/ui components | **Partly** | Our own components, made from the parts that shadcn/ui uses (Radix, class-variance-authority, tailwind-merge). The shadcn/ui files themselves are not used | Owner: accept |
| 4 | Take the oldest queued job | **Different** | A project whose evaluation has begun is finished first, then the oldest job is next. Otherwise no score is ready until every project is marked | Owner: this question is still open |
| 4.3 | Real models through OpenRouter | **Partly** | The client is built and tested against the fake server only. The worker has no internet, and Docker Compose passes no keys. See [REAL_LLM_CHECKLIST.md](../REAL_LLM_CHECKLIST.md) | Owner |
| 4.3 | A backup model follows the same rule | **Not done** | There is no backup model. If a judge does not work, the project goes to a person. Models are never switched | Owner: accept |
| 4.3 | Warn at 80% of the provider limit, pause at 100%, continue by itself | **Partly** | Built, tested with made-up limits only | Test with real judges |
| 4.7 | Calibration targets | **Partly** | The calculation is proved (J7). How good the real judges are is unknown | Needs real judges and at least 10 past projects |
| 5 | Delete uploaded files after 90 days | **Partly** | ZIP files and code of the teams are deleted (O8). Problem statement files and starter code stay | Owner: accept, or delete them too |
| 6.1 | Calibo logo | **Not done** | The name as text, as the plan says for now | Owner gives the file |
| 7.11 | Remove unused parts | **Partly** | The list is in PROGRESS.md, "Waiting for the owner". Nothing was removed | Owner approves |
| 7.12 | Secret scan in CI | **Partly** | The workflow exists, but never ran, because nothing was pushed | After the first push |
| 7.13 | Setting changes in the audit log | **Partly** | Changes of a hackathon are recorded. Settings of the server are in `.env`, can only be seen in the app, and a change there leaves no entry | Owner: accept |
| 7.8 | HTTPS in production | **Partly** | Works with a certificate that the test made. No real domain was tested | Owner gives domain and certificate |

## Additions that the plan does not name

Cancel an evaluation, "Next step" on the dashboard, "Similar, worth a look" from 40%, change your own password, search in Accounts, sample data, scripts for the security scan, the production test and the clean setup.

## Everything else

| Section | Requirement | State | Proof |
|---|---|---|---|
| 1 | One organisation, many hackathons, kept apart | Done | C1, L2, N6 |
| 1 | Not in version 1: GitHub links, running code, video, AI detection, participant portal | Not built, as asked | |
| 2 | React, Vite, TypeScript, Tailwind, Lucide, TanStack Query, React Hook Form, Zod, Recharts | Done | `frontend/package.json` |
| 2 | FastAPI, Pydantic, SQLAlchemy, Alembic, PostgreSQL, one worker with a jobs table, Docker Compose | Done | `docker-compose.yml`, F11 |
| 3.1 | Own rubric for each hackathon, nothing fixed in the code, 4 and 6 criteria | Done | C1, F2, F5, Q1 |
| 3.1 | Drafts, exactly 100 marks, copy, order, versions, archive | Done | C2 to C7 |
| 3.1 | Change after the start: warning, reason, all projects again, no mixing | Done | C6, C7, N5, Q1 |
| 3.1 | Read-only after publishing, 409, and 403 for other roles | Done | C8, `test_rubrics.py` |
| 3.1b | Typed text, files, ZIP, preview, CSV, warnings, limit, versions, starter code | Done | B1 to B7, E6 |
| 3.2 | All nine rules, and every row of the table | Done | G1 to G16, `test_judging.py` |
| 3.2 | Round 2 does not mention scores or a disagreement | Done | F4 |
| 4 | All projects are checked before any is evaluated | Done | E1 |
| 4 | Only allowed changes of the status, continue after a crash | Done | F11, `test_worker.py` |
| 4.1 | Packer: what stays, what goes, secrets, trimming, same hash | Done | D3 to D8 |
| 4.2 | Duplicates, plagiarism, no request for held projects, decisions, late copies | Done | E1 to E11, N4 |
| 4.3 | Two makers, no knowledge of each other, strict format, 3 attempts, cost and budget | Done | F1 to F12 |
| 4.3 | Request without storing or training (`data_collection: deny`) | Done in the request, real effect not tested | `judges/client.py` |
| 4.4 | Evidence check, 70% | Done | F7 |
| 4.5 | Review by a person | Done | H1 to H10 |
| 4.5 | Publishing blocked with 409, then read-only | Done | K1, K3 |
| 4.6 | Reports as TXT and PDF, versions, team version | Done | I1 to I7 |
| 4.7 | Dashboard with charts, live queue, finish time, cost | Done | J1, J2, F10 |
| 5 | Tables, versions, audit log that cannot be changed unseen | Done | K4, P7 |
| 6 | Three roles, all screens | Done | L1, L3, M1 |
| 6.1 | Colours as variables, dark mode, own fonts, layout, search | Done | M1, M2, O4 to O7 |
| 6.1 | Results: sort, filter, search, pages, choose columns, export | Done | J4, J5a, J5b |
| 6.1 | Loading, empty, error and no-access states | Done | M3 |
| 6.1 | Keyboard, contrast, reduced motion, 1440, 1366, 768 and 390 px | Done | M1, M4, M5 |
| 7 | Security requirements | See [SECURITY_AUDIT.md](../SECURITY_AUDIT.md) | |
| 8 | Final audit | Done by the developer, not by an outsider | [SECURITY_AUDIT.md](../SECURITY_AUDIT.md) |
| 10 | Starts on a clean machine with the README | Done | Q5, `scripts/test-clean-setup.sh` |
| 10 | Demo with two hackathons, four paths, rubric change, TXT and PDF | Done | Q1 |
| 10 | README: setup, variables, roles, backup and restore, leaked keys | Done | `README.md` |
