# Progress

Read this file and MASTER_PROMPT.md at the start of every session.

## Phases

| Phase | State |
|---|---|
| 1. Foundation, sign-in, security, design | Done. Design approved |
| 2. Hackathons, rubrics, upload, queue, packer, plagiarism gate | Not started. Waiting for review of the Phase 1 test results |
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
- The preview screens use sample data. The dashboard and review screen are not connected to the server yet.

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

## To do later

- Phase 2: worker service, upload limit of 300 per hour (setting exists, not used yet), larger Nginx body limit for uploads only.
- Phase 5: screens for accounts and the audit log. Their API works now.
- Phase 6: backup and restore scripts, container image scan, semgrep, SECURITY_AUDIT.md, load the charts only when needed.
- Needed from the owner: logo file, LLM keys (in `.env`), production domain and certificate.
