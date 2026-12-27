# Progress

Read this file and MASTER_PROMPT.md at the start of every session.

## Phases

| Phase | State |
|---|---|
| 1. Foundation, sign-in, security, design | Done. Design approved |
| 2. Hackathons, rubrics, upload, queue, packer, plagiarism gate | Done. Waiting for review |
| 3. Judges, fake LLM server, scoring engine, round 2 | Not started |
| 4. Manual review, reports, publishing | Not started |
| 5. Dashboard, results, exports, usage, calibration | Not started |
| 6. Full tests, security audit, documentation | Not started |

## Not tested yet

- **Safari.** The sign-in tests run only in Chrome. The message for dropped cookies is tested with a simulated browser, not in Safari. With plain http, Safari needs `COOKIE_SECURE=false`; with https it is expected to work, but nobody has tried.
- Firefox, Edge, and real phones and tablets. Small screens were tested by resizing Chrome.
- Screen readers. Automated accessibility checks and keyboard tests pass, but nobody has listened to the app.
- The CI workflow. It runs only after a push to GitHub.
- A real certificate and domain. Production mode was tested with a self-signed certificate, before the last changes to sign-in.
- A container image scan, semgrep, and load with many users at once (Phase 6).
- The dashboard, results and review screens still use sample data. They are connected in Phases 4 and 5.
- **Real LLMs.** The gate is tested with a local HTTP server in place of the two judges. No real model was called.
- Large uploads. The 100 MB limit is tested with a lower limit and a false size header, not with a real 100 MB project.
- A hackathon with hundreds of projects, and the memory limit of the worker container. The time limit is tested.
- The similarity limit on real hackathon projects. See the measurements below.
- Production mode with the new worker service. Only its settings were checked.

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
- After evaluation has started, another rubric cannot be activated. Phase 3 adds the confirmation and re-evaluation.
- The menu shows only pages that work with real data.

## To do later

- Phase 3: start evaluation from the queue, both judges, activation of a new rubric after evaluation has started.
- Phase 5: screens for accounts and the audit log. Their API works now.
- Phase 6: backup and restore scripts, container image scan, semgrep, SECURITY_AUDIT.md, load the charts only when needed.
- Needed from the owner: logo file, LLM keys (in `.env`), production domain and certificate.
