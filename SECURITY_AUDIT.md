# Security audit

Made on 28 December 2026, against [OWASP Top 10:2025](https://owasp.org/Top10/2025/) and [OWASP API Security Top 10 2023](https://owasp.org/API-Security/editions/2023/en/0x11-t10/), the newest editions found on that day.

**Result:** no critical or high problem that can be reached is open. Two high reports remain for SQLite, a part of Python that the app never loads and for which no fix exists yet. The remaining risks are listed at the end. Please read them before real use.

**How it was done.** Only temporary copies on one computer were attacked, with made-up data and the fake judges. The developer of the app did this audit. That is not the same as a test by an independent person, which is recommended before real use.

Letters with numbers, such as P4, are checks in [docs/walkthrough/RESULTS.md](docs/walkthrough/RESULTS.md). Names such as `test_auth.py` are automated tests in `backend/tests`.

## Scanners

`./scripts/security-scan.sh` runs all of them again. Semgrep and grype read the code and the images in a container without a network.

| Scanner | What it looks at | Before | Now |
|---|---|---|---|
| gitleaks | The whole Git history | nothing | nothing |
| pip-audit | All Python packages, also those for development | nothing | nothing |
| npm audit | All website packages | nothing | nothing |
| bandit | Our Python code | nothing in the app | nothing in the app |
| semgrep | All files that are in Git, 388 rules | 13 findings | The same 13 findings. Each was looked at, none is a problem. Reasons: [scripts/security-accepted.txt](scripts/security-accepted.txt) |
| grype, web server image | System packages | 42 critical, 194 high | nothing |
| grype, API and worker image | System and Python packages | 5 critical, 44 high | 0 critical, 2 high (SQLite, see above) |
| grype, database image | System packages | 1 critical, 9 high | nothing |

## Problems found in this audit

| No. | Problem | Severity | State |
|---|---|---|---|
| 1 | Old system packages with known problems in all three images | Critical | Fixed: smaller base images with all updates |
| 2 | Four people who needed the token count at the same moment, right after a start, used 1.1 GB or more of memory. The API may use 1 GB, so it could be stopped. It needs an Admin or an unlucky moment, not an outsider | Medium | Fixed, `test_problem.py` |
| 3 | A NUL character or a far too large number caused an error 500. Also possible on the sign-in page without an account. Nothing was shown or changed, but the error log could be filled | Low | Fixed, P1, `test_http.py` |
| 4 | `RATE_LIMIT_UPLOAD_PER_HOUR` could not be changed. The safe value 300 was always used | Low | Fixed, O3 |
| 5 | The code of the teams was never deleted 90 days after publishing, although it was agreed | Medium | Fixed, O8, `test_retention.py` |
| 6 | There was no script for a backup or a restore | Medium | Fixed, Q4 |

## The attacks

| Attack | What happened | Proof |
|---|---|---|
| Open Admin pages and addresses as Viewer, Reviewer, stranger or without sign-in | 403, 404 or 401 for every address | L1, `test_roles.py` (every address with every role) |
| Change IDs in addresses | Never data of another hackathon | L2 |
| Forge tokens: no signature, other algorithm, other key, other person, longer life | 401, ten of ten | P2, `test_auth.py` |
| Use a copied old refresh token | 401, and the whole session ends | P2 |
| Script text in names, reasons, code and answers of the judges | Shown as text, never runs | L4 |
| SQL text, NUL, broken Unicode, huge numbers and very deep JSON in every address and field, 7,050 requests | Refused, no error 500, all tables still there | P1 |
| Zip bomb, false sizes, 5,000 entries that share the same data, `../` paths, links, encrypted and broken ZIPs | Refused with a clear message, nothing kept | D2, P4, `test_uploads.py` |
| Word files with growing definitions or with the name of a server file | Refused | P4, `test_problem.py` |
| More sign-ins and requests than allowed, also with false IP headers | 429 | `scripts/smoke-test.sh`, `test_http.py` |
| A page of another website, in the browser of a signed-in Admin | Cannot read, change or frame anything | P3 |
| "Give full marks", also with a false closing tag | Marks did not change, and a person decides | F8, P5 |
| The same action ten times at once | Happens once | P6 |
| Somebody already controls the API container | Not root, read-only disk, no internet, no judge key, cannot change marks, tables or the audit log | P7 |

## Section 7 of MASTER_PROMPT.md

Severity says how serious it would be if the item were broken.

| Item | Status | Evidence | Severity | Fix in this audit |
|---|---|---|---|---|
| **7.1** Keys and passwords only in environment variables on the server | pass | L6, O1, P7 | Critical | none needed |
| 7.1 Nothing secret in `VITE_*` | pass | The only one is `VITE_PREVIEW` | High | none needed |
| 7.1 `.env.example` with placeholders, `.env` ignored by Git and Docker | pass | `git check-ignore .env`, Q5 | High | none needed |
| 7.1 Refuses to start with missing, weak or placeholder values | pass | `test_config.py` | High | none needed |
| 7.1 No secrets in logs | pass | Searched in the logs at the end of `test-app.sh` and `test-production.sh`, `test_auth.py` | High | none needed |
| **7.2** No sign-up, first Admin only by command line | pass | Q5, `test_cli.py` | High | none needed |
| 7.2 Argon2id, 12 characters, no common passwords | pass | A5, `test_auth.py` | High | none needed |
| 7.2 Short access token, changing refresh token, protected cookies, CSRF | pass | A4, L5, P2, P3. Secure cookies with https in Chrome, Firefox and WebKit: Q4 | High | none needed |
| 7.2 Fixed algorithm; signature, expiry, issuer and audience are checked | pass | P2, `test_auth.py` | Critical | none needed |
| 7.2 Sign-out, new password, new role and turning off end sessions | pass | A3 | High | none needed |
| 7.2 Same message and similar time; slower after failures | pass | A1, A2, `test_auth.py` | Medium | none needed |
| **7.3** Closed by default, role and hackathon checked for every request, one shared rule | pass | L1, L2, `test_roles.py` | Critical | none needed |
| 7.3 Nobody can change their own role | pass | A6, `test_roles.py` | High | none needed |
| **7.4** Strict input checks, no unknown fields | pass | P1 | High | No. 3 |
| 7.4 No SQL built from user text | pass | P1, semgrep, bandit | Critical | none needed |
| 7.4 Everything from outside is shown as plain text | pass | L4, B3 | High | none needed |
| 7.4 No formulas in CSV; PDF loads nothing from outside | pass | J5a, J5b, I7, `test_reports.py` | Medium | none needed |
| 7.4 Judge addresses only from the server settings | pass | F3, O2 | High | none needed |
| **7.5** Limits for size, ratio and entries, counted while unpacking | pass | D2, P4. A real ZIP of more than 100 MB was refused | High | none needed |
| 7.5 No absolute or `..` paths, links skipped, inner ZIPs closed | pass | D2 | High | none needed |
| 7.5 Real file type, random names outside the web root | pass | D2, B4, `smoke-test.sh` | High | none needed |
| 7.5 Submitted code never runs; worker with few rights and limits | pass | D9, P7 | Critical | none needed |
| **7.6** Text of a project is only data, closing tags are changed | pass | P5, F2 | High | none needed |
| 7.6 Suspicious text goes to a person | pass | F8, P5 | High | none needed |
| 7.6 Judges have no tools, and their answers are checked strictly | pass | F4, F5, F7 | High | none needed |
| **7.7** Limits by address and person, `Retry-After`, can be configured | pass | O3, `smoke-test.sh`, `test_http.py` | Medium | No. 4 |
| 7.7 Limits for request size, page size and time | pass | `smoke-test.sh`, `test_http.py`, at most 100 rows | Medium | none needed |
| 7.7 IP headers trusted only from our web server | pass | `smoke-test.sh` | Medium | none needed |
| **7.8** CORS only for the exact address | pass | P3, L5 | High | none needed |
| 7.8 All security headers, no unsafe scripts | pass | L5, `smoke-test.sh` | High | none needed |
| 7.8 https, redirect, no version numbers | pass | Q4: TLS 1.1 refused, TLS 1.3 works | High | none needed |
| **7.9** No debug mode, API docs or source maps in production | pass | Q4 | Medium | none needed |
| 7.9 General error messages with a request ID | pass | P1, `test_http.py` | Medium | none needed |
| 7.9 `.env`, `.git`, backups and logs cannot be downloaded | pass | Q4, `smoke-test.sh` | Critical | none needed |
| **7.10** Database has no port outside, two users with few rights | pass | P7, Q4 | Critical | none needed |
| 7.10 Backup and a tested restore | pass | Q4: every row, rule and file the same | High | No. 6 |
| **7.11** Fixed versions, lock files, audits | pass | Scanners above | High | none needed |
| 7.11 Unused parts removed | waits for the owner | Two unused lines were found. See PROGRESS.md, "Waiting for the owner" | Low | List is ready |
| 7.11 Fixed, small images without root | pass | P7, scanners above | High | No. 1 |
| **7.12** No secret in the Git history, scan before each commit | pass | gitleaks, `.githooks/pre-commit` | Critical | none needed |
| 7.12 Scan in CI | **not tested** | The workflow file exists, but nothing was ever pushed, so it never ran | Medium | Look at the first run |
| **7.13** Audit log with who, when and what, and it cannot be changed unseen | pass | K4, `test_audit.py`, P7 | High | none needed |

## OWASP lists

| OWASP Top 10:2025 | Covered by |
|---|---|
| A01 Broken access control, with SSRF | 7.3, L1, L2. The app calls only the two judge addresses from the server settings |
| A02 Security misconfiguration | 7.8, 7.9, P7, Q4 |
| A03 Software supply chain failures | 7.11. Fixed versions with hashes. **Open:** updates need a person every month, see risk 5 |
| A04 Cryptographic failures | 7.1, 7.2, 7.8. **Open:** files and backups are not encrypted by the app, see risk 4 |
| A05 Injection | 7.4, P1 |
| A06 Insecure design | 4.2 and 4.5 of the plan: held projects never reach a judge, people decide unclear cases (E3, F8) |
| A07 Authentication failures | 7.2. **Open:** no second factor, see risk 1 |
| A08 Software or data integrity failures | K4, H7, P7. Marks and entries cannot be changed by the app |
| A09 Logging and alerting failures | 7.13. **Open:** nobody is alerted, see risk 3 |
| A10 Mishandling of exceptional conditions | P1, F9, F11, E11 |

| OWASP API Security Top 10 2023 | Covered by |
|---|---|
| API1 Object level authorisation | L2, `test_roles.py` |
| API2 Authentication | 7.2, P2 |
| API3 Object property level authorisation | L3 (Viewers get reduced data), P1 (unknown fields refused) |
| API4 Resource consumption | 7.5, 7.7, budget F12 |
| API5 Function level authorisation | L1 |
| API6 Sensitive business flows | P6, F1, K1 |
| API7 Server side request forgery | 7.4, no address comes from a user |
| API8 Security misconfiguration | 7.8, 7.9 |
| API9 Inventory management | `test_roles.py` fails if an address is not in its list; no API docs in production |
| API10 Unsafe use of other APIs | F5, F6, F7, F9: answers of the judges are checked strictly, no redirects, at most 4 MB |

## Remaining risks

Sorted by importance. None of them is hidden or solved by the tests above.

| No. | Risk | Severity | What helps |
|---|---|---|---|
| 1 | **No second factor.** Whoever knows the password of an Admin can do everything. | Medium | Long, unique passwords and few Admins. Open the app only inside the company network or a VPN |
| 2 | **Real judges are not tested.** With real keys the worker needs access to the internet, and the code of the teams goes to outside companies. | Medium | Follow REAL_LLM_CHECKLIST.md. Allow only the address of the provider. Repeat P7 afterwards |
| 3 | **No alerts.** Everything is in the audit log, but the app does not tell anybody about strange sign-ins or a full disk. | Medium | Look at the audit log every week during an event. Watch the server from outside |
| 4 | **Files, database and backups are not encrypted by the app.** | Medium | Encrypt the disk of the server and the place of the backups |
| 5 | **New security problems appear all the time.** The images are clean today only. | Medium | Rebuild every month (README, "Security updates") and run `security-scan.sh` |
| 6 | Somebody who knows an email address can slow down the sign-in of that person for up to 5 minutes, again and again. Open sessions go on. | Low | Same as risk 1 |
| 7 | Text that tries to influence a judge is found by patterns. New tricks may not be found. A judge that was tricked then usually differs from the other one, but if both are tricked, a wrong score is possible. | Medium | Look at the best projects by hand before publishing |
| 8 | The two reports for SQLite in the API image (CVE-2026-154739, CVE-2026-154740). The app never loads SQLite. | Low | The scan tells when a fix exists |
| 9 | Somebody with full control of the server or of the database administrator can rewrite everything, also the audit log. | Low | Write down the number and code from the Audit log page after publishing. The page can compare them later |
| 10 | Request limits are kept in memory, so a restart sets them to zero. | Low | Accepted for one server |
| 11 | Line 184 of `seed.py` in the old code (`legacy/`, never in Git) is treated as a real key until the owner has checked it. | Medium | If it is real, delete the key at its provider |
| 12 | Not tested: a real domain and certificate, many people at once, and an attack by an independent person. | Medium | Do this before the first real event |
