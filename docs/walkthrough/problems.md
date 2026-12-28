## Problems found and fixed

Each problem has a test, so that it cannot come back unseen.

| No. | Found in | Problem | What changed | Test |
|---|---|---|---|---|
| 1 | A3 | A person could not change their own password after the first sign-in. | "Change password" in the account menu. Other browsers are signed out. | A3, `auth.test.tsx` |
| 2 | A4 | After an expired session and a reload, the sign-in page did not say why. | The page now says that the session has ended. | A4, `auth.test.tsx` |
| 3 | A5 | With more than 25 accounts, one account was hard to find. | Search by name or email on Accounts. | A5, `test_uploads.py` |
| 4 | A6 | Two Admins could turn each other off at the same moment. | These changes now run one after the other, and the second one is refused. | A6, `test_auth.py` |
| 5 | B4, D2 | A file above the size limit of the web server gave a message without an explanation. | Plain messages for "too large", "not available" and "took too long". | D2, `api.test.ts` |
| 6 | F10 | The evaluation could be paused, but not cancelled. MASTER_PROMPT.md does not mention cancelling, the test file does. | "Cancel evaluation". Finished results stay, and the rest can be started again with the same judges and rules. | F10, `test_judging.py` |
| 7 | F | The fake judge server kept every request and slowly filled its memory. | It keeps the newest 100. | F4 |
| 8 | G15 | After the API was created again with other settings, the web server still used its old address. Every request failed until a restart. | The web server asks for the address again every 5 seconds. | G15 |
| 9 | G16 | When no judge marked a project and a person decided, the project page did not explain the score. | The page says that a person decided, and why. | G16 |
| 10 | I1 | Two downloads of the same PDF were not the same file, because each had the time of the download inside. | The PDF has the date of the decision. | I1, `test_reports.py` |
| 11 | M3 | Full-page messages such as "Not found" had no main heading for screen readers. | They have one. | M3 |
| 12 | M5 | After closing a dialog, the keyboard focus was lost. | It goes back to the button that opened the dialog. | M5, `auth.test.tsx` |
| 13 | M3 | Without a connection, signing in seemed to do nothing. | The page says at once that the server cannot be reached. | M3 |
| 14 | M7 | A first-time Admin did not see what to do next. | "Next step" on the dashboard, with a link. | M7, `next-step.test.tsx` |
| 15 | M2 | The Projects table was wider than its box on a tablet and a phone. | Notes stand below the team name on small screens. | M4 |
| 16 | M2 | After fix 15, long notes lay over the status on a phone. The check in M4 did not see it, only the picture did. | The notes wrap, and M4 now finds text that lies over the next column. | M4 |
| 17 | M2 | The column "Reviewer's reason" of the report was cut off on a tablet and a phone. | On small screens the reasons stand below the table. | M4 |
| 18 | M2 | Projects could say "Failed" where Results and the dashboard did not. | All use the same rule. | `status.test.tsx` |
| 19 | F10 | All projects were marked first, and only then were the judges compared for any of them. No score was finished until the very end, and an early cancel left nothing finished. | A project that has begun is finished first, with round 2, before the next one begins. | F10, `test_judging.py` |
| 20 | F10 | If the last project finished at the moment of a cancel, the dashboard said "Start the evaluation", but there was nothing to start. | The server refuses to cancel a finished evaluation. "Next step" and the Queue page also handle the case that nothing is left. | F10, `next-step.test.tsx`, `test_judging.py` |
| 21 | Full suite | Right after the check for copies, the Setup page could still show the time before it. Removing or replacing the starter code then compared all projects again **without asking**, and that can take scores back. | The server refuses until the Admin has confirmed, and both places on the Setup page then ask. | E6, `starter.test.tsx`, `problem.test.tsx`, `test_problem.py`, `problem.spec.ts` |
| 22 | Full suite | A menu, dialog or field opened right after closing another one could close or lose the focus, because the app gave the focus back a moment too late. A test with quick keys failed in 11 of 40 runs. The first fix covered only dialogs; menus had the same fault. | Menus and dialogs share one rule: the focus goes back only if nothing else has it by then. | `screens.spec.ts` (40 runs each, also with a delay) |
| 23 | Phase 6 | MASTER_PROMPT.md asks to delete the uploaded files 90 days after publishing. This was agreed (decision 8), but never built, and no check of sections A to N asked for it. | The worker deletes the ZIP files and the code. Scores, reasons, short quotes and reports stay. The Publish page says so before publishing. The database refuses to delete code before that. | O8, `test_retention.py` |
| 24 | O5 | The Projects page kept the old word in its search field when another link changed the search. | The field follows the address. | O5 |
| 25 | P1 | A NUL character in a search or an email, or a job number that is far too large, caused an error 500. Nothing was shown or changed, but every such request filled the error log. | The app answers 422 with a clear text, for every address. The log names only the kind of the error, never the value. | P1, `test_http.py` |
| 26 | Image scan | The images were built on older base images. The scan reported 42 critical and 194 high problems in the web server image, 5 and 44 in the API image, 1 and 9 in the database image. | Smaller base images with all security updates. Afterwards: web server and database nothing, API 0 critical and 2 high in SQLite, which the app never loads and for which no fix exists yet. | `scripts/security-scan.sh` |
| 27 | P4 | `RATE_LIMIT_UPLOAD_PER_HOUR` in `.env` had no effect, because Docker Compose did not pass it to the app. The limit was always 300. | Docker Compose passes it, and `.env.example` names it. | O3 |
| 28 | Firefox | When several people needed the token count at the same moment, right after a start, each request loaded the tokenizers again. Four people used up to 1.25 GB, and the API may use 1 GB. | They are loaded once, and the others wait. Four people: 0.75 seconds and 291 MB. | `test_problem.py` |
| 29 | Firefox | One library tried on every page whether it may run text as a program. Our security policy blocked it, as it should, but Firefox reported an error each time. | The library no longer tries. | `zod.test.ts`, Q2 |
| 30 | Comparison with MASTER_PROMPT.md | The sample data had only one hackathon. The plan asks for two with different rubrics, all four paths and a rubric change. | `scripts/add-demo.sh` adds a second one. | Q1 |
| 31 | Comparison with MASTER_PROMPT.md | The pictures were checked at 1440, 768 and 390 px, not at 1366 px. | 1366 px was added. | M1 |
| 32 | M1 | On a phone the Accounts page was 109 px too wide as soon as one person had not signed in with a new password yet. The note could not wrap, and the button "Change" was outside the screen. | The note wraps. | M1 always has such a person now |
| 33 | G16 | If somebody opened the app in the few seconds of a restart, the page stayed on "The server is starting" until a click on "Try again". | The page looks again every 3 seconds and opens by itself. | `auth.test.tsx`, G16 |
| 34 | M2 | On a laptop of 1366 px the table "By judge" on the Usage page was cut off. The costs were only visible after scrolling inside the box. | The two boxes are below each other until the screen is 1536 px wide. | M1 looks at every table on laptops now |
| 35 | M2 | On a laptop of 1366 x 768 the last menu item, "Settings", was half hidden for Admins. | Each menu item is 4 px less tall on small laptops. | M1 looks at the whole menu now |

Some tests of this walkthrough had mistakes of their own, for example a wrong button name. They were corrected.
No expected result was changed and no check was weakened.
