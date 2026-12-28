# Progress

Read this file and MASTER_PROMPT.md at the start of every session.

## Phases

| Phase | State |
|---|---|
| 1. Foundation, sign-in, security, design | Done. Design approved |
| 2. Hackathons, rubrics, upload, queue, packer, plagiarism gate | Done. Approved |
| 3. Judges, fake LLM server, scoring engine, round 2 | Done with the fake server only. Approved |
| 4. Manual review, reports, publishing, user accounts screen (moved from Phase 5) | Done with the fake server only. Approved |
| 5. Dashboard, results, leaderboard, exports, usage, calibration, audit log screen | Done with the fake server only. Approved |
| 5b. Problem statement from text, files or a ZIP (asked for before Phase 6) | Done with the fake server only |
| Full test of Phases 1 to 5 (FULL_TEST_PROMPT.md) | Done: 117 of 117 checks passed, 22 problems found and fixed. Results: [docs/walkthrough/RESULTS.md](docs/walkthrough/RESULTS.md) |
| 6. Full tests, security audit, documentation | Tests done: 137 of 138 checks passed, Q6 waits for a decision. Waiting for the owner's review |

## Phase 6, step by step

The steps come from FULL_TEST_PROMPT.md. A new session continues at the first step that is not done.

| Step | State |
|---|---|
| 1. Settings page and search in the top bar | Done: section O, 8 of 8 |
| 2. Security audit | Done: [SECURITY_AUDIT.md](SECURITY_AUDIT.md), section P, `scripts/security-scan.sh` |
| 3. WebKit and Firefox | Done: the whole browser suite, 50 of 50 in each |
| 4. Production mode with the worker, backup and restore | Done: `scripts/test-production.sh` |
| 5. Clean setup with only the README | Done: `scripts/test-clean-setup.sh`, on an empty machine (Docker in Docker). By hand also all key replacements and the developer steps from a fresh clone |
| 6. Comparison with MASTER_PROMPT.md, line by line | Done: [docs/COMPARISON.md](docs/COMPARISON.md) |
| End: sections A to Q again, M2 by eye, full suite, commit | Done on 28 December 2026: 137 of 138 checks. 979 backend tests, 130 website tests, 50 browser tests each in Chrome, Firefox and WebKit. Q6 is not met: 2 high reports for SQLite without a fix |
| Update of the owner's copy | Not done. Less than 15 GB was free after the tests. It still runs commit acca2b5. First `./scripts/backup.sh`, then `docker compose up -d --build --wait` and `docker compose restart fake-llm` |

## Waiting for the owner

0. **The two SQLite reports (Q6).** Accept them until a fix exists, or remove SQLite from the image? Removing it changes the image, so everything has to be tested again.
1. **Remove two unused lines?** `DOCS_DIRS` and `DATA_DIRS` in `backend/app/packer/rules.py` are lists that nothing reads. No unused package, route, file or test account was found. Nothing was removed.
2. **Keep the extras?** The sample data, the design preview (`/preview`) and `legacy/` (320 MB, not in Git) are not needed to run the app. They stay until the owner decides.
3. The points marked "Owner" in [docs/COMPARISON.md](docs/COMPARISON.md), above all the order of the queue and TanStack Table.
4. Logo file, LLM keys (in `.env`), production domain and certificate.
5. `seed.py` line 184 in the old code: a real key or not?

## Not tested yet

- Real phones and tablets, Edge, and Safari itself. WebKit, the engine of Safari, and Firefox passed the whole browser suite. With plain http, Safari needs `COOKIE_SECURE=false`; with https it works.
- Screen readers. Automated accessibility checks and keyboard tests pass, but nobody has listened to the app.
- The CI workflow. It runs only after a push to GitHub.
- A real certificate and domain. Production mode was tested with a certificate that the test made.
- Many users at once, and an attack by an independent person.
- **Word files from Microsoft Word.** The reader was tested with files made by the tests, which follow the Word format, and with one made by macOS. No file that Microsoft Word, Google Docs or LibreOffice saved was available.
- PDFs were tested from three programs. In a PDF a table is only text at certain places, so columns that are very close together, or cells with several lines, can come out wrong. That is why the Admin has to check the text.
- **Accuracy.** Every calibration so far used the fake server. It proves the calculation, not that the real judges are good.
- The CSV file was opened in Numbers and Excel, not in Google Sheets.
- Speed was measured with 200 made-up teams on one Mac with one user, not on a server and not with many users.
- The finish time in the live queue was tested only with fast fake answers.
- **Publishing in the browser.** Only live results can be published, and only the fake server is used. So a successful publish was tested in the backend, with the mode set to live while the fake server still answered, and in the screen with a simulated server. In the browser only the block was tested.
- PDF reports were opened with one PDF reader (PDFium, as in Chrome) and checked by eye. Not in Preview or Acrobat, not printed, and not checked for screen readers.
- Names in Indian languages, Arabic, Hebrew, Thai, Chinese, Korean and others were checked by eye by someone who does not read them all.
- Two people reviewing the same project at the same moment was tested one after the other, not truly in parallel.
- **Real LLMs.** No real model was called and no code left the computer. Both judges are played by `tools/fake-llm`. So nobody knows yet how good, how fast or how strict the real models are, how often they break the answer format, or what they really cost. Prices and context sizes were read from the public OpenRouter list on 28 December 2026.
- **Network access for real LLMs.** The worker runs in a network without internet, and Docker Compose passes no keys. Both must change before real models can be used, and only after the owner says so.
- Provider token limits were tested with made-up limits and use, not with a real provider.
- Large uploads. The 100 MB limit is tested with a lower limit and a false size header, not with a real 100 MB project.
- A hackathon with hundreds of projects, and the memory limit of the worker container. The time limit is tested.
- The similarity limit on real hackathon projects. The small projects used for the measurements below were written for this test by one author.

## Approved decisions

1. Old code is in `legacy/`: reference only, never in Git or Docker images. Nothing was deleted.
2. The rule that ignores code found in more than 50% of projects applies only with 10 or more projects.
3. Test-mode results can never be published. The final demo uses real LLM keys with a few small projects.
4. The status list stays as written. A replaced upload gets a "not the kept version" flag; a failed job is a job state.
5. Draft and unused rubrics can be deleted. Used rubrics are only archived.
6. Viewers see the dashboard, scores and leaderboard, but no source code, judge details or full reports.
7. **Viewers must not receive plagiarism reasons, matched teams or on-hold details. The server leaves them out of the reply.**
8. Ninety days after publishing, delete the ZIP and packed text. Keep scores, short quotes and reports.
9. Calibration projects pass the plagiarism gate, stay off leaderboards, and each run follows the full scoring rules.
10. Late uploads are allowed until publishing.
11. Four tables were added to the list in the prompt: `auth_sessions`, `queue_state`, `plagiarism_checks`, `calibration_runs`.
12. Never push to GitHub without asking.
13. The similarity limit stays at 50%. Pairs from 40% up to the limit are shown to the Admin as "Similar, worth a look". They are information only: never on hold, never in the way of the evaluation, never sent to Reviewers or Viewers.
14. `seed.py` line 184 in the old code counts as a real key until the owner confirms. Never use or print it.
15. DocuMind AI is a separate project. Do not touch it.
16. Teams see the reasons for changed marks. Reviews open only after submissions close.

## Decisions made while building Phase 1

- Migrations add tables in the phase that uses them. Phase 1 has users, auth_sessions, hackathons, hackathon_members and audit_log.
- For Viewers, held projects are counted as "Queued". The preview shows this. Phases 2 and 5 must do it on the server, with tests.
- Someone who opens a hackathon they are not assigned to gets 404, not 403, so its existence is not revealed.
- Roles and sessions are read from the database on every request, so changes apply at once.
- Refresh tokens rotate. A replaced token used again after 10 seconds ends the session.
- After 5 wrong passwords for one email the wait grows from 15 seconds to 5 minutes, also for unknown emails.
- Rate limits are kept in memory, so the API must run as one process. They reset when it restarts.
- A failed login is logged without the typed email, because people sometimes type a password there.
- An Admin cannot change their own role, status or temporary password.
- The secret scan is a Git hook that uses Docker, not the pre-commit package, so there is nothing more to install.
- Judge B is always striped in charts as well as coloured. The two judge colours in the prompt are too alike for colour-blind people.
- The review form starts empty, so the reviewer chooses which judge to start from.
- After sign-in the page asks for the account again, to check that the browser kept the cookies. When a session ends on any screen, the app returns to sign-in and says why.
- Dialogs do not use Radix Overlay, and menus are not modal, because both add inline styles that our security policy blocks.
- The product is called "Hackathon Evaluation" until a name and logo are provided.

## Decisions made while building Phase 2

- **How copies are found.** Names that a project defines itself are replaced by a placeholder before comparing, so renaming does not hide a copy. Names from libraries stay as they are. Replacing every name, as first planned, marked 16 of 66 pairs of unrelated open-source libraries as copies at 50%. With this rule it is 0 of 66 (highest 43.9%), and the renamed sample copy still scores 98.6%.
- An unsafe ZIP is refused during upload, stored nowhere, and noted in the audit log. A ZIP that turns out to be bad while it is packed (a false size, or no source code) becomes "Needs review" with UNSUPPORTED_SUBMISSION.
- One request carries one ZIP, so a bad file cannot affect the others.
- A second upload by the same team is never a match. Nobody's evaluation starts until an Admin chooses which version to keep. A team that is on hold or disqualified cannot escape by uploading again.
- Submissions cannot be opened again after closing. Late projects are accepted one by one, and are compared with all others first.
- The similarity limit and starter code cannot change after the first check, so all projects are compared by the same rules.
- If a check fails or anything changes during it, nothing from it is used, and nothing is evaluated.
- The judge client accepts only a project ID and asks the gate itself, so no code path can send a held project to a model.
- The gate looks at matches and decisions, not only at the status. A wrong status in the database does not open it.
- A decision covers exactly the matches the Admin saw. If there are new ones, it is refused and the Admin has to look again.
- The menu shows only pages that work with real data.

## Decisions made while building Phase 3

- **Only the fake LLM server is used.** `LLM_MODE=fake` is the default. In this mode the app refuses to start with any judge address outside this computer. Docker Compose passes no LLM setting or key, and the worker has no internet.
- **Independent judges.** Each judge runs in its own thread and saves its answer on its own. Only the VERIFY step reads both answers. Round 2 sends the same request plus one fixed sentence: "Check every criterion again against its level guide and the lines you cite, then score." It does not say that this is a second round.
- **The database also protects the score.** It refuses a final score that is not the higher of the two, or a gap above 5. The app's database user cannot change or delete marks.
- `REEVALUATION_ROUND` is on by default. When it is off, a gap above 5 goes straight to manual review. A hackathon keeps the value and the judges it started with.
- A flagged project (possible instructions to judges, or main code left out) is marked once by both judges, then goes to manual review. It never gets a second round.
- An evaluation starts only when an Admin confirms the estimate. Estimates assume the longest possible answers, so real use is lower. The budget check uses the same numbers, so it stops before the budget is passed.
- When a provider refuses a key, when the budget is used up or when the judges in the settings change, the hackathon stops and waits for an Admin. Projects are not marked as failed for that. At a token limit it waits and continues by itself.
- After a rubric change, all clean projects are marked again from round 1. Old results are kept but do not count. An answer that arrives after the change is dropped.
- A late copy withdraws the score of the project it matches, until an Admin decides.
- Evidence counts as confirmed only if the quote is really in the named lines.

## Decisions made while building Phase 4

- **Final marks by a person are free.** The rule "the higher of the two" is only in the table of the judges' results. Reviews have their own tables, with their own rules in the database: the marks must add up, no mark can be above its maximum, and a changed mark needs a reason.
- The server adds up the total. A request that contains a total is refused.
- A change makes a new review and a new report. The app's database user cannot change or delete the old ones, only mark them as replaced.
- Reviews are possible only after submissions are closed. If two people work on one project, the second one is refused and told to look again.
- A judge without a complete answer cannot be the start of a review. A ZIP that no judge saw starts from an empty form.
- After a rubric change, or a late copy, reviews no longer count, like the scores of the judges. They are kept and their reports say "Superseded".
- **Team version.** It has the final marks, the reasons for changed marks and how to improve. It leaves out the reviewer, the reason codes, the overall justification (treated as an internal note) and the marks of the judges. The review form tells the reviewer which text the team can read. Only Admins can open it. Before publishing it says that it is a preview.
- Reports come from saved data with a fixed template, never from an LLM. The screen, TXT and PDF draw the same list of parts, so they cannot differ.
- PDFs are made with fpdf2, which knows no HTML in our use, and loads no files or addresses from the text. Pillow, which it only needs for images, is not installed, because it has a known problem without a fix (CVE-2026-137940).
- The fonts (Inter and Noto, 21 MB) are downloaded while the image is built, from one fixed version, and checked by hash. A letter without a font is shown as its number, for example [U+13080].
- Viewers get a score only after publishing.
- After publishing, everything in the hackathon is read-only.

## Decisions made while building Phase 5

- **One source for all numbers.** `services/results.py` makes one list of teams. The dashboard, results page, leaderboard and CSV file are made from it, so they cannot differ. A bar, a number and a link use the same filters.
- **Viewers.** Private values are removed from that list before it is counted, sorted or filtered, so even the order of the rows says nothing. The replies for Viewers have their own classes without fields for judges, reasons or matches.
- **"Disqualified" is now "Not ranked" for Viewers**, also on the Projects page. A team is disqualified only as a copy, so the word itself is plagiarism information.
- Results count one row for each team. The Projects page still lists every upload.
- The leaderboard uses one rubric version: the active one. Equal scores share a rank and the next one is skipped (1, 2, 2, 4). The rank is the place in the whole hackathon, also in a filtered list.
- Viewers can export CSV with the columns they can see. Every export is in the audit log.
- CSV: a cell that starts with = + - @ (also their wide forms, and after spaces) gets an apostrophe in front.
- The warning at 80% is there for the budget of a hackathon and for the token limits of a provider. The evaluation stops before a request that could go over the budget, so it can stop below 100%.
- **A calibration set is a hackathon that only Admins see.** So it uses the same gate, judges, rules, queue and budget. It has no members, is never on a leaderboard and can never be published.
- Calibration: at least 10 projects, 3 repeats. Errors use every repeat, the order (Spearman) uses the average of each project. Results without an automatic score are counted and shown, not hidden. There is no report from a part of a run, and finished results cannot be changed or deleted, not even by the app.
- **Audit log.** The hash chain could not see that the newest entries were deleted. Now the database also keeps the number of entries and the last hash. Somebody who controls the whole database could still forge everything, so the screen shows a code to save elsewhere, which finds that as well.
- The charts are loaded only with the pages that show them.
- The Settings screen and the search in the top bar were not part of this phase. They are proposed for Phase 6.

## Decisions made while building the problem statement (5b)

- Each saved text is a version. Results of the judges and reviews by people know which version they were made with, and the leaderboard uses only the current one. The database refuses to change a text that the judges have used.
- The limit is 8,000 tokens (`PROBLEM_TOKEN_LIMIT`). It is counted with the tokenizers of both judges, and the higher number counts. A longer text is refused, never cut.
- Files are read by the worker beside the queue, so nobody waits for the judges. Each file is read in its own process with 60 seconds and 1 GB of memory.
- The box fills itself from the ticked files and follows the ticks, the order and the number of CSV rows, but only while nobody has edited the text. After an edit it asks: add below, replace, or keep.
- The Preview is made from the text for the judges and from nothing else, so the two tabs cannot differ. If somebody edits the first line of the CSV data or its column list, that part is shown as normal text or as a normal table.
- CSV: the column list is calculated from the whole file. Types are whole number, number, date, yes or no, text and empty. A value such as 007 counts as text. An example has at most 60 characters.
- The warning about emails and phone numbers is a guess from their form. It can miss some and can be wrong, so it only warns.
- "empty" uses the normal muted grey in italics. A lighter grey fails the contrast rule for accessibility.
- Word: pictures, charts, headers, footnotes and comments are not read, and the Admin is told so. Files with macros are refused.
- From a ZIP, members can open the chosen documents, not the ZIP itself, because it can hold the starter code.
- The starter code could not change after the check before. Now it can, and all projects are compared again. Teams that were already **disqualified stay disqualified**, because that decision is final.
- Two teams that both handed in only the starter code are not a match.
- Uploads that are never saved are deleted after 24 hours.
- The API container may use 1 GB instead of 512 MB, because counting tokens needs about 320 MB.

## Decisions made during the full test of Phases 1 to 5

The problems found and fixed are listed in docs/walkthrough/RESULTS.md. These choices belong to them:

- **Cancel evaluation** (test F10; MASTER_PROMPT.md does not mention it): finished results stay. A project that is with the judges right now still gets its answers, because they are paid for, but its next step does not start. The rest waits and can be started again. Then the same judges, mode and number of rounds are used; if the server settings now name other judges, the start is refused.
- **Order of the queue:** a project whose evaluation has begun is finished, round 2 included, before the next one begins. Otherwise the oldest job is first. MASTER_PROMPT.md says "take the oldest queued job" and speaks of the stages of a job. Here each stage is a job of its own, so with the plain order every project had to be marked before the first score was finished.
- **Change password** is in the account menu, for every role. All other browsers of that person are signed out.
- **Accounts** can be searched by name and email, on the server.
- Changes of a role, and turning accounts off, run one after the other, so the last active Admin can never disappear.
- The web server asks Docker for the address of the API again every 5 seconds.
- A PDF carries the date of the decision, not of the download. The same report is always the same file.
- **Next step** on the dashboard is shown only to Admins, and not for calibration sets.
- Without a connection the app says so at once. It does not wait silently.
- New or removed starter code after the check compares all projects again. The server refuses it until the Admin has confirmed, because the page can be a few seconds behind.
- `scripts/add-demo.sh` adds the hackathon "DEMO - sample data". It goes through the functions of the app, not through a sign-in. Its two made-up people are disabled accounts without a password, so nobody can sign in with them. It stops if a kind of result is missing, and it never changes existing accounts or hackathons.
- The pictures of the walkthrough (50 MB) are not in Git. `scripts/walkthrough.sh test` makes them again.
- "Failed" is shown only while a project waits for the work that failed, everywhere by the same rule.

To repeat the test: `scripts/walkthrough.sh up`, `scripts/walkthrough.sh test`, `scripts/walkthrough-report.py`, `scripts/walkthrough.sh down`. A result older than the last change of the app counts as "not tested".

## Decisions made while building Phase 6

- **Settings** are only shown. A change is made in `.env`, because a web page that can change limits or judges would be a new way to attack the app.
- After 90 days the ZIP files and the code of the teams are deleted. The files of the problem statement and the starter code stay, because they belong to Calibo.
- The images are based on Alpine, because the older bases had known problems without a fix.
- A backup is a copy of the database and the files, made while the app runs. A restore first fills a second database, so a failure does not destroy the first.
- `scripts/security-scan.sh` fails on every finding that nobody has judged. The judged ones are in `scripts/security-accepted.txt`, each with a reason.

## Before real LLMs

The full list for the owner is in [REAL_LLM_CHECKLIST.md](REAL_LLM_CHECKLIST.md). Nothing on it was done yet.

## Similarity measurements (limit unchanged at 50%)

From `scripts/measure-similarity.sh`, with 11 small projects. "50% copied" means that half of the lines of the new project come from the other team.

| Pairs | Lowest | Middle | Highest | At or above 50% |
|---|---|---|---|---|
| Unrelated, both Flask (15) | 10.2 | 15.5 | 26.1 | 0 |
| Unrelated, both Express (10) | 12.5 | 16.2 | 24.8 | 0 |
| Unrelated, different frameworks (30) | 0.6 | 2.6 | 5.4 | 0 |
| 30% copied, names changed (500) | 23.8 | 41.7 | 61.7 | 9% |
| 50% copied, names changed (500) | 38.4 | 54.8 | 72.1 | 82% |
| 70% copied, names changed (500) | 55.6 | 70.0 | 89.1 | 100% |

A limit of 45% would catch 96% of the half-copied projects, and 40% would catch 99%. But unrelated open-source libraries reached 43.9% in Phase 2, so 40% could put honest teams on hold. The owner decided to keep 50% and to show pairs from 40%.

## To do later

- Before real LLMs: see REAL_LLM_CHECKLIST.md.
- Needed from the owner: logo file, LLM keys (in `.env`), production domain and certificate.
