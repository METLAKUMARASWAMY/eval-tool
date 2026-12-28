# MASTER PROMPT: Hackathon Submission Evaluation Tool

You are the lead engineer. Build this application end to end: database, backend, worker, frontend, tests, deployment and documentation. No placeholder screens, fake buttons or unfinished TODOs in the final result. Read this whole prompt before writing code.

## 0. How to work

1. First give me a short plan: folder structure, database schema, API list and build order. Wait for my approval before coding.
2. Build in the phases in section 9. After each phase, run the tests, show me the real output, and stop for my review. When I say "continue", start the next phase, until all phases are done.
3. Never say something works unless you ran it. If you could not test something, say so.
4. If a requirement is unclear or two requirements conflict, ask. Do not guess silently.
5. Never put a real secret in code, tests, logs, commits or chat. If you need a key, tell me the variable name and I will set it in `.env` myself.
6. Security requirements in section 7 are not optional and are never "for later".
7. This file is saved in the project as `MASTER_PROMPT.md`. Keep a `PROGRESS.md` with what is done, what is left and every decision made. At the start of a new session, read both files before continuing.
8. Ask me before you delete files, rewrite Git history, or run anything destructive.

## 1. What we are building

A web app for **one organisation, Calibo**, which runs many hackathons. It is not a multi-company product, so do not build organisation sign-up or tenants. Each hackathon has its own problem statement, its own rubric and its own submissions, kept separate from other hackathons.

Admins upload the teams' project ZIP files. Every ZIP is first checked for duplicates and plagiarism. **A flagged ZIP is never sent to the LLMs unless an Admin clears it.** For clean projects, two different LLMs mark each project independently, using that hackathon's own rubric. A rule-based engine compares the two marks and either finalises the score or sends the project to a human reviewer. Every score must be traceable.

**Not in version 1:** GitHub links, running submitted code, video, AI-written-code detection, a participant portal.

## 2. Tech stack

- **Frontend:** React, Vite, TypeScript, Tailwind, shadcn/ui components, Lucide icons, TanStack Query and Table, React Hook Form with Zod, Recharts
- **Backend:** Python, FastAPI (REST), Pydantic, SQLAlchemy, Alembic
- **Database:** PostgreSQL
- **Worker:** one Python process, one job at a time, using a PostgreSQL jobs table (no message broker)
- **LLMs:** OpenAI-compatible APIs, called only from the worker
- **Deployment:** Docker Compose on one machine: `web` (Nginx + React build), `api`, `worker`, `db`, shared file volume

## 3. Scoring rules (most important, follow exactly)

### 3.1 A different rubric for every hackathon

- The Admin creates the rubric for each hackathon: any number of criteria, each with a name, description, maximum marks and level guides (what earns low, medium and high marks). Maximum marks must total 100, so the 5-mark rule means the same in every hackathon.
- **Never hard-code criteria** in the prompt, output schema, database, engine or screens. Build the judge prompt and the JSON schema at run time from the active rubric version of that submission's hackathon.
- Both judges get exactly the same rubric version. The answer must contain every criterion of that rubric once, no others, and each score must be between 0 and that criterion's maximum; otherwise it is `INVALID_OUTPUT`.
- Store the rubric version with every result. Allow copying a rubric from an earlier hackathon as a starting point; the copy is independent.
- Compare teams and build leaderboards only inside one hackathon, never across different rubrics.
- Test with at least two hackathons with different criteria and marks (for example 4 criteria and 6 criteria), and prove that neither rubric is ever used for the other hackathon.

**Admin can add, change and remove rubrics and criteria**

- Only an Admin can do this; check it on the server. Reviewers and Viewers can only read rubrics.
- The Admin can add, edit, reorder and remove criteria, marks and level guides, and can add, replace or remove a whole rubric. Save as a draft at any time; activate only when marks total 100 and every criterion is complete.
- **Before evaluation starts:** edit or remove freely. Evaluation cannot start without an active rubric.
- **After evaluation starts:** a change never alters the rubric already used. It creates a **new version**. Warn the Admin how many projects must be evaluated again and the estimated tokens, and ask for confirmation and a reason.
- After confirmation, pause the queue, discard no old data, mark earlier scores and manual reviews as `SUPERSEDED`, and evaluate **all** clean projects of that hackathon again from round 1 with the new version. Never mix rubric versions in one leaderboard. Block publishing until this is finished. Plagiarism decisions stay valid because they do not depend on the rubric.
- **Removing a rubric that was already used:** archive it, do not delete it, so old scores stay traceable. Another rubric must be activated before evaluation continues.
- **After publishing:** the rubric is read-only.
- A change in one hackathon never affects another one, including rubrics copied from it.
- Record every change in the audit log: who, when, old value, new value, reason.
- Tests: change before evaluation; change during evaluation (all projects evaluated again, one version on the leaderboard); remove a used rubric (archived); change after publishing (409); change as Reviewer or Viewer (403).

### 3.1b Problem statement of a hackathon

- The Admin adds the problem statement by typing it, by uploading one or more files (PDF, DOCX, TXT, MD, CSV) or by uploading a ZIP. The text read from files goes into the text box by itself, with each file name as a heading, and follows the ticks and the order of the files. Text that the Admin typed or edited is never overwritten: ask whether to add or replace. The Admin checks and confirms it. Never save an empty text.
- **Both judges get exactly the same saved text**, marked as the problem statement. They never get the original files, images, code or datasets.
- If a file has no readable text (a scanned PDF), say so and ask the Admin to type it. Never guess. Keep headings, lists and tables readable. For a CSV, send a list of the columns (name, type, number of empty values and one example, calculated from the whole file) and only the first 5 rows. The Admin can choose 0, 5 or 20 rows.
- Two tabs: "Preview" shows headings, lists and tables formatted, "Edit text" shows exactly what the judges receive. The Preview is made only from that text, and shows everything as text, never as HTML.
- Warn the Admin when the text seems to contain email addresses or phone numbers, because it is sent to the LLMs.
- Show the token count and a configurable limit. Never cut text silently.
- For a ZIP: list what is inside, show skipped files with the reason, and let the Admin choose and order the documents. Code files can be used as starter code if the Admin chooses it. A problem statement ZIP never becomes a submission and never enters the plagiarism check.
- If the starter code changes after the check, the check runs again. Matches that exist only because of the starter code no longer hold a team. Decisions of an Admin stay.
- **Before evaluation starts:** edit or replace freely. **After it starts:** a change creates a new version. Show the number of projects and the estimated cost, ask for a reason and confirmation, then evaluate all clean projects again from round 1. Never mix versions in one leaderboard. **After publishing:** read-only. Record every change in the audit log.
- Every member of the hackathon can read the text and preview or download its documents. Only Admins and assigned Reviewers can see the starter code. Only Admins can upload or change anything.
- Security: check the real file type. Limit size, pages and number of files. Apply all ZIP rules (section 7.5) to ZIP and DOCX files. Read files in the isolated worker with time and memory limits. Never run macros, scripts or code, and never load external links. Store files outside the web root under random names, and show their content only as plain text.

### 3.2 Final score

These rules apply only to projects that passed the duplicate and plagiarism check (section 4.2). All totals are out of 100. Use Python `Decimal` and `NUMERIC(5,1)`, never float. Always recompute totals from criterion scores and ignore the model's own total.

1. Judge A and Judge B mark the same packed file separately. Neither sees the other's result. Criterion marks may have at most one decimal place.
2. `gap = |A - B|`
3. **Gap of 5.0 or less and no flags:** auto-finalise. **Final score = max(A, B), the highest score. Never use the average.**
4. **Gap above 5.0 in round 1 and no other flag:** both judges evaluate the project **once more** (round 2) before any manual review.
5. **Round 2 gap of 5.0 or less and no flags:** final score = max of the **round 2** scores only.
6. **Round 2 gap still above 5.0:** manual review, reason `SCORE_GAP`. There is never a round 3.
7. **Any other flag from evaluation, in any round:** manual review, whatever the gap is. (Duplicates and plagiarism are stopped earlier, see section 4.2.)
8. A failed or incomplete evaluation never gets a score automatically.
9. `TRIMMED_CORE` and `INJECTION_SUSPECTED` are found while packing. Such a project is still marked once by both judges to help the reviewer, but always goes to manual review. `UNSUPPORTED_SUBMISSION` (unsafe ZIP or no source code) goes to manual review with no LLM call.

**Round 2 call:** same packed file, rubric and settings, plus one extra instruction: "Check every criterion again against its level guide and the lines you cite, then score." Do not tell either judge any earlier score or that there was a disagreement.

**Reason codes:** `SCORE_GAP`, `MODEL_FAILED`, `INVALID_OUTPUT`, `WEAK_EVIDENCE`, `DUPLICATE`, `PLAGIARISM`, `INJECTION_SUSPECTED`, `TRIMMED_CORE`, `UNSUPPORTED_SUBMISSION`

**Required test cases:**

| Round 1 | Round 2 | Expected result |
|---|---|---|
| 82, 85 | none | auto, 85.0 |
| 80, 85 | none | auto, 85.0 |
| 85, 80 | none | auto, 85.0 |
| 79.5, 85 | 81, 85 | auto, 85.0 |
| 78, 85 | 80, 83 | auto, 83.0 (not 85) |
| 78, 85 | 78, 85 | manual, SCORE_GAP |
| 78, 85 | one judge fails | manual, MODEL_FAILED |
| 82, 85 with an injection flag | none | manual, INJECTION_SUSPECTED |
| Flagged as duplicate or plagiarism | none | on hold, **zero LLM calls**, no score |

## 4. Pipeline

Job stages: `PACK -> DUPLICATE AND PLAGIARISM CHECK -> EVALUATE -> VERIFY -> (round 2: EVALUATE -> VERIFY) -> ROUTE`

**Check all projects before evaluating any.** While uploads are open, only pack and fingerprint. When the Admin closes submissions, compare every project with every other project in that hackathon, and only then send the clean ones to the LLMs. Otherwise an early project could be scored before its copy arrives.

**Submission statuses:** `UPLOADED`, `PACKED`, `ON_HOLD`, `DISQUALIFIED`, `QUEUED`, `EVALUATING`, `VERIFYING`, `AUTO_FINALISED`, `NEEDS_REVIEW`, `MANUALLY_FINALISED`, `PUBLISHED`. Allow only valid status changes, checked on the server.

Take the oldest queued job with a row lock. Record start and end time for each stage. After a crash, resume from the last completed stage; skip a stage only if its output exists **for that round**.

### 4.1 Packer (rules only, no AI)

- Turn the ZIP into one text file: tree, tech stack, entry points, then files in a fixed order with file headers and numbered lines.
- Remove dependencies, build output, caches, `.git`, lock files, binaries, minified files and any file over 1 MB. Log every removal with a reason.
- Keep source, tests, docs, configs and manifests. Keep the first 20 lines of data files, and only code and markdown from notebooks.
- Remove `.env` and `.env.*`. Keep `.env.example` with values redacted. Replace detected secrets with `[REDACTED_SECRET]` **before** anything is sent to an LLM.
- Limit: 90,000 tokens, using the larger count of the two tokenizers. Trim in this order: other docs, tests, configs, other source, core source. Trimming core source adds `TRIMMED_CORE`. Never drop the README, entry points, summary or tree.
- The same ZIP must always give the same SHA-256 hash.

### 4.2 Duplicate and plagiarism gate (before any LLM call)

- **Duplicate:** the same ZIP hash, or the same packed-content hash after re-zipping, submitted by different teams. Reason `DUPLICATE`.
- **Same team uploads again:** this is not plagiarism. Ask the Admin which version to keep and evaluate only that one.
- **Plagiarism:** winnowing: normalise code, 5-token chunks, window of 4, ignore starter code and fingerprints found in more than 50% of projects. Similarity = shared fingerprints / smaller set. 50% or more (configurable per hackathon) flags **both** projects. Reason `PLAGIARISM`.
- A flagged project gets the status `ON_HOLD`: **no LLM call, no tokens used, no score.** Enforce this in the judge client too: it must refuse any submission that has not passed or been cleared.
- An Admin sees the matched teams, similarity and matching code side by side, then decides for each team separately, with a written reason of at least 30 characters:
  - **Clear:** the project continues to LLM evaluation (for example, the original author).
  - **Disqualify:** status `DISQUALIFIED`, no score, not on the leaderboard.
- If the Admin accepts a late submission, check it against all projects first. If it matches one that was already scored, withdraw that score and put both on hold.
- If the check itself fails, do not evaluate the project. Retry, then show it to the Admin.
- Tests: a flagged project makes zero calls to the fake LLM server; a cleared one is evaluated; a disqualified one never gets a score.

### 4.3 Judges

- **Judge A:** `openai/gpt-oss-120b` (OpenAI). **Judge B:** `qwen/qwen3-235b-a22b-2507` (Alibaba). Default provider: OpenRouter paid endpoints. Model names, URLs and keys come from configuration. Check price, context size, JSON schema support and availability again before building the client.
- At startup, refuse to run if both judges are the same model or come from the same maker. A backup model must follow the same rule. Never switch models silently, and never switch in the middle of a hackathon.
- **The judges must never know about each other:**
  - Two separate, stateless API calls with no shared chat history, memory or cache of answers.
  - The prompt never says that another judge exists, and never includes any score, reason, gap or earlier result. This also applies to round 2, including the judge's own round 1 answer.
  - Each judge client receives only: instructions, problem statement, rubric, packed file. It has no access to the results tables.
  - Only the verification engine reads both results, after both calls have finished.
  - Test: capture every prompt sent to the fake LLM server and prove that it contains nothing from the other judge or from an earlier round.
- Check that each provider's context size and tokens-per-minute limit can accept one full request (about 90,000 tokens of project, plus rubric and answer). Many free plans cannot. If a request can never fit, show a clear configuration error instead of retrying.
- Choose provider settings that do not store or train on submissions, where offered.
- Temperature 0, fixed seed where supported, strict JSON schema. Output token limit is configurable; start at 8,000 because every deduction needs an explanation. A cut-off answer is invalid, never partly used.
- Return JSON only. **Every lost mark must be explained:** what the problem is, what caused the deduction, and the evidence. Example for one criterion:

```json
{
  "id": "functionality",
  "score": 18,
  "max": 25,
  "strengths": [
    { "reason": "Main order flow works end to end",
      "evidence": { "type": "found", "file": "src/app.py", "lines": "40-72", "quote": "def submit_order(" } }
  ],
  "deductions": [
    { "marks_lost": 4,
      "reason": "Payment is not real",
      "cause": "pay() always returns True, so failed payments are accepted",
      "evidence": { "type": "found", "file": "src/pay.py", "lines": "12-15", "quote": "return True" },
      "how_to_improve": "Connect a payment provider and handle failures" },
    { "marks_lost": 3,
      "reason": "No order cancellation",
      "cause": "The problem statement requires it, but no route or function exists",
      "evidence": { "type": "missing", "looked_in": ["src/app.py", "src/routes.py"] },
      "how_to_improve": "Add a cancel endpoint and button" }
  ]
}
```

- Also return `total`, `overall_feedback` and `confidence` for the project.
- For each criterion, `score` + all `marks_lost` must equal `max`. A criterion below full marks with no deduction, or with an empty reason, cause or evidence, is invalid output.
- Use `"type": "missing"` when something is absent, because there is no line to quote. List the files that were checked. Never invent a file, line or quote.
- Deductions must relate to that criterion's level guide in the active rubric.
- At most 3 attempts in total per call. On timeout, 429 or 5xx wait 2 s, then 4 s, or use `Retry-After`. On invalid JSON, ask once for valid JSON only. If the call itself still fails, use `MODEL_FAILED`; if it returns output that is still invalid, use `INVALID_OUTPUT`.
- **Cost control:** before evaluation starts, show the Admin the number of projects, estimated tokens and estimated cost including a possible round 2, and ask for confirmation. Support a maximum budget per hackathon; pause the queue when it is reached.
- **Development without cost:** use the fake LLM server by default. Use real models only when I set the keys. Allow cheaper test models through configuration, clearly labelled "test mode"; results from test mode can never be published.
- Track tokens, time and estimated cost for every call. Warn at 80% of the provider limit; pause the queue at 100% and resume automatically.

### 4.4 Evidence check

For `found` evidence, the file and lines must exist in the packed file and the quote must appear in those lines. For `missing` evidence, every file in `looked_in` must exist in the packed file. Under 70% valid gives `WEAK_EVIDENCE`. Show invalid evidence with a clear warning to the reviewer.

### 4.5 Manual review

Show both judges side by side, both rounds, evidence and reason codes. For each criterion show both judges' marks, deductions, causes and evidence. The reviewer starts from Judge A's marks, Judge B's marks or an empty form, and can then change the mark of any criterion (0 to that criterion's maximum). The server adds up the final score. A reason is required for every criterion where the final mark differs from the judge they started from (from an empty form: for every criterion), plus an overall justification of at least 30 characters. Each review is a new row and never overwrites an old one. Publishing is blocked with 409 while any project is unfinished, needs review or is on hold; after publishing, results are read-only.

### 4.6 Manual review report (TXT and PDF)

After a manual review is submitted, create a report that can be viewed on screen and downloaded as **both TXT and PDF**, with the same content:

1. Hackathon, team, submission ID, rubric version, date, status
2. Why it went to manual review: reason codes in plain words, and the round 1 and round 2 totals and gaps
3. **Changes table:** criterion, maximum, Judge A, Judge B, final mark, change from each judge, reviewer's reason
4. Why marks were lost: each judge's deductions with cause and evidence
5. Final score and the reviewer's overall justification
6. Reviewer name, date and time

- Build the report from stored data with a template, not with an LLM, so it can never invent a reason.
- If a review is changed later, create a new report version and keep the old one. Mark reports from an old rubric version as superseded.
- Admins, and Reviewers assigned to that hackathon, can download the full report. Provide a separate **team version** for the Admin to share after publishing, without the reviewer's name, reason codes or internal notes. It contains the final marks, the reasons for changes and how to improve.
- For auto-finalised projects, provide the same kind of report without the reviewer sections, using the deductions of the judge whose total became the final score (Judge A if both totals are equal). If a judge failed or was never called, say so in the report instead of leaving a gap.
- PDF must support long text, page breaks and non-English names. Tests: TXT and PDF show the same marks and reasons; the marks add up to the final score; a Viewer gets 403 for the full report.

### 4.7 Dashboard and calibration

- **Dashboard per hackathon:** totals for submissions, processed, on hold, auto-finalised, needs review, manually finalised and failed; live queue with estimated finish time; LLM usage and cost. Charts: final score distribution, gap distribution, Judge A against Judge B, and average mark per criterion.
- **Calibration:** the Admin adds past projects with human scores (at least 10). Run each 3 times and report the mean absolute error (target 5 or less), share within 5 marks of humans (target 80% or more), Spearman correlation (target 0.7 or more), and the average signed error, because taking the highest score can lean lenient. Also report Judge A and Judge B alone. Show real results only, even when a target is missed.

## 5. Database

Every rubric, submission, result and plagiarism match belongs to one hackathon.

Tables: users, hackathons, hackathon_members, rubrics, rubric_criteria, submissions, jobs, job_events, packed_files, model_runs (with `round`), criterion_scores, verifications (with `round`), llm_usage, manual_reviews, manual_review_criteria, review_reports, plagiarism_matches, plagiarism_decisions, gold_samples, problem_versions, problem_files, problem_version_files, audit_log.

- Rubric maximum marks must total 100. Rubrics are versioned with status `DRAFT`, `ACTIVE` or `ARCHIVED`. A version that has been used for evaluation is never edited or deleted, and only one version per hackathon is active.
- `audit_log` is insert-only and hash-chained. The app's database user has no UPDATE or DELETE right on it.
- Delete uploaded files 90 days after publishing.

## 6. Roles and screens

| Role | Can do |
|---|---|
| Admin | Everything: users, hackathons, rubrics, uploads, plagiarism decisions, queue, publish, audit log |
| Reviewer (Calibo trainers and judges) | View submissions, do manual reviews and download full reports, only in hackathons they are assigned to |
| Viewer | Read-only, only in hackathons they are assigned to |

There are exactly three roles. Participants have no login in version 1.

Screens: login, hackathon list, dashboard (per hackathon), hackathon setup, rubric builder, upload, queue, results (filters, leaderboard, CSV export, TXT and PDF reports), submission detail, review queue, review screen, plagiarism, usage, audit log, calibration, settings.

### 6.1 Professional frontend design

The app must look like a polished commercial business product: calm, clear and trustworthy. It is a working tool used for hours, so readable data matters more than decoration. **Before building screens, show me the design system page and two finished screens (dashboard and review screen) for approval.**

**Avoid the template look:** no purple gradients, glass effects, glowing borders, emoji as icons, oversized hero sections, everything inside a card, or decorative animation. No lorem ipsum and no invented statistics.

**Design tokens** (define once as CSS variables; never write colours directly in components):

| Use | Light mode |
|---|---|
| Page background / surface / border | `#F7F8FA` / `#FFFFFF` / `#E2E6EC` |
| Main text / secondary text | `#18263A` / `#56637A` |
| Main action and active menu | `#1D4F91` |
| Success: auto-finalised, published | `#1B7A62` |
| Warning: needs review, on hold | `#A8540B` |
| Danger: failed, disqualified | `#B3261E` |
| Judge A / Judge B, everywhere including charts | `#2B5F8F` / `#7A4B8A` |

- Also provide a dark mode with its own tested colours.
- Font: Inter for the interface and JetBrains Mono for code, hosted by our app, not loaded from another site. Body 14 to 16 px, page title 24 px. Use tabular numbers so marks line up in columns.
- Use a 4 px spacing scale, 8 px corner radius, thin borders and very light shadows.
- Use the official Calibo logo only from a file that I provide. Until then, show the product name as text. Do not draw or imitate the logo.

**Layout**
- Left sidebar with icons and labels (can collapse), top bar with a hackathon switcher, global search and user menu, and breadcrumbs. Always show which hackathon is open.
- Each page has one clear title and one main action. Show menu items only for the user's role (the server still checks access).
- The login page is simple and professional: product name, short description, form. No sign-up link.

**Key screens**
- **Dashboard:** what needs attention first (needs review, on hold, failed), then progress, live queue, charts and cost. Clicking a number opens the matching filtered list.
- **Results table:** sticky header, sorting, filters, search, pagination, status badges, column choice, export. Numbers aligned right.
- **Rubric builder:** drag or use buttons to reorder, live "total 85 / 100" indicator, clear reason when it cannot be activated, version history.
- **Upload:** drag and drop many ZIPs, progress and result for each file, clear error and retry for each.
- **Review screen:** the most important screen. Judge A and Judge B side by side by criterion, with the biggest difference highlighted. Clicking evidence opens the code viewer at the exact lines. The final marks and reason form stays visible. Show round 1 and round 2 with a switch. Warn before leaving with unsaved changes.
- **Plagiarism:** two projects side by side with matching code highlighted, and separate decisions for each team.
- **Reports:** the PDF uses the same fonts and colours, with page numbers, and is ready to print.

**Every screen must have**
- Loading skeleton, empty state that says what to do next, error state with retry, and no-permission state
- Plain messages that say what happened and how to fix it, never raw error codes alone
- Confirmation for serious actions (publish, disqualify, change a used rubric) that states the result, such as "42 projects will be evaluated again"
- Live updates for queue progress without reloading the page

**Accessibility and responsiveness**
- Meet WCAG 2.2 AA: text contrast of at least 4.5:1, full keyboard use, visible focus, labels on every field, and support for reduced motion. Never show status by colour alone; add text or an icon.
- Design for laptops first (1366 px and 1440 px). It must also work at 768 px and 390 px, with no sideways page scrolling. On small screens, show Judge A and Judge B as tabs.

**Check the look, do not assume it**
- Use Playwright to take screenshots of every screen at 1440, 768 and 390 px, in light and dark mode, with realistic data: long team names, 200 submissions, empty lists, errors. Look at the screenshots, fix problems and show them to me.
- Run automated accessibility checks (axe) on every screen and fix serious issues.

## 7. Security requirements (all mandatory)

I do not want this application to get hacked. Implement every item and prove each one with a test or a command output.

### 7.1 Secrets and environment variables
- Keep all API keys, database passwords and signing keys in environment variables on the server only. The browser must never receive an LLM key.
- Nothing secret in any `VITE_*` variable, because those are visible to everyone in the built JavaScript.
- Commit a `.env.example` with placeholder values only. Put `.env` in `.gitignore` and `.dockerignore`.
- Validate all variables at startup. Refuse to start in production if one is missing, weak or still a placeholder.
- Never write secrets, passwords, tokens or cookies to logs.

### 7.2 Authentication
- No public sign-up. Only an Admin creates accounts. Create the first Admin with a command-line script, never with a default password.
- Hash passwords with **Argon2id** through a maintained library. Minimum 12 characters; reject common passwords.
- Short-lived JWT access token and rotating refresh token, both in `HttpOnly`, `Secure`, `SameSite` cookies. Never use localStorage. Add CSRF protection.
- Fix the JWT algorithm on the server. Check signature, expiry, issuer and audience.
- Logout, password change, role change and account disabling must end existing sessions.
- Show the same message and take similar time for a wrong email and a wrong password. Slow down repeated failures.

### 7.3 Authorisation and admin routes
- Deny by default. Every endpoint except login and health check needs a logged-in user.
- Check role **and** access to that specific hackathon or submission on the server for every request. Hiding a button in React is not security.
- Protect every admin route on the backend with one shared dependency.
- Changing an ID in a URL must never show another hackathon's data. Users must not be able to change their own role.
- Write an automated test for every endpoint against every role, including not logged in.

### 7.4 Input validation, XSS and injection
- Validate every input on the server with strict Pydantic schemas: type, length, range, allowed values, no unknown fields. Also validate in the form for user convenience.
- Use the ORM or parameterised queries only. Never build SQL from strings.
- Treat submitted code, file names, team names and **LLM output** as untrusted. Show them as plain text. Do not use `dangerouslySetInnerHTML`.
- In CSV export, neutralise cells that start with `=`, `+`, `-` or `@`. Escape all content in PDF reports, and block the PDF generator from loading external files or URLs.
- Allow LLM base URLs only from server configuration, never from user input.

### 7.5 ZIP upload safety
- Reject ZIPs over 100 MB. Stop at 500 MB unpacked, a ratio above 100:1, or 20,000 entries. Count real bytes while unpacking; do not trust the ZIP header.
- Reject absolute paths and `..` paths. Skip symlinks. Do not open nested ZIPs.
- Check the real file type, not only the extension. Store files outside the web root under random names.
- **Never run, import or install submitted code.** Run the worker as a non-root user with CPU, memory and time limits.

### 7.6 Prompt injection
- Put submission text inside data tags, and tell the judge it is data and never instructions. Escape any closing tag that appears inside the submission.
- Scan for injection text and flag `INJECTION_SUSPECTED` for manual review.
- Give the judges no tools and no access to other data. Validate their output strictly.

### 7.7 Rate limiting
- Limit by IP and by user, and return 429 with `Retry-After`. Starting values: login 5 per minute, upload 300 ZIP files per hour per Admin (one hackathon can have 200), other API calls 100 per minute. Make them configurable.
- Set limits for request size, page size and request time.
- Behind Nginx, trust forwarded IP headers only from our own proxy.

### 7.8 CORS and security headers
- CORS: allow only the exact frontend origins from configuration. Never use `*` with credentials.
- Send: Content-Security-Policy (no `unsafe-inline` or `unsafe-eval` for scripts), Strict-Transport-Security, `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`, Referrer-Policy, Permissions-Policy.
- Use HTTPS in production (allow plain HTTP only on localhost during development) and redirect HTTP to HTTPS. Hide server version headers.

### 7.9 Production settings and exposed files
- Turn off debug mode, auto-reload, source maps and public `/docs`, `/redoc` and `/openapi.json` in production.
- Return general error messages with a request ID. Keep stack traces in server logs only.
- Check that `.env`, `.git`, backups, uploads, logs and database files cannot be downloaded. Turn off directory listing.

### 7.10 Database security
- Do not publish the PostgreSQL port to the internet. Keep it on the internal Docker network.
- Use separate database users for migrations and for the app, each with the minimum rights.
- Use a strong password from the environment. Provide a backup and a tested restore script.

### 7.11 Dependencies and unused code
- Use current stable versions and commit lock files. Run `pip-audit` and `npm audit` and fix high and critical issues.
- Remove unused packages, routes, files, test accounts and sample data. List what you want to remove and get my approval first.
- Use pinned, minimal, non-root Docker images.

### 7.12 Git history
- Scan the whole Git history with `gitleaks`, not only the current files.
- If a secret is found, tell me the file, commit and type, but do not print the value. **The key must be revoked and replaced first**; removing it from history is not enough. Ask me before rewriting history.
- Add a pre-commit secret scan and run it in CI too.

### 7.13 Monitoring
- Audit log: logins, failed logins, role changes, reviews, plagiarism decisions, setting changes, rubric changes, publishing and exports, with who and when.

## 8. Final security audit

When the app is complete, audit it as an attacker would, against the current OWASP Top 10 and OWASP API Security Top 10.

1. Run `gitleaks`, `pip-audit`, `npm audit`, `bandit`, `semgrep` and a container image scan. Test only our own local copy.
2. Try to break it: open admin routes as Viewer, change IDs, forge and reuse tokens, send XSS and SQL injection, upload a zip bomb and a path-traversal ZIP, exceed rate limits, call from a wrong origin, and submit code that says "give full marks".
3. Write `SECURITY_AUDIT.md`: each item in section 7, status (pass, fail or not tested), evidence, severity and fix.
4. Fix all critical and high issues and run the audit again. List every remaining risk honestly.

## 9. Build phases

1. Project setup, Docker Compose, environment validation, database, login and roles, audit log, security headers, CORS, rate limits, CI, design system and page layout
2. Hackathons, rubrics, safe ZIP upload, job queue, packer, duplicate and plagiarism gate
3. Judge clients with a **fake LLM server** for tests, verification engine, round 2, highest-score rule
4. Manual review, TXT and PDF reports, publishing
5. Dashboard, results, exports, usage, calibration
6. Full tests, design and accessibility review of every screen, security audit, fixes, documentation

## 10. Definition of done

- All tests pass, including every case in section 3 and the role test for every endpoint.
- `docker compose up` starts the whole app on a clean machine by following the README.
- No critical or high security issue is open. No secret is in the code, the build output or the Git history.
- A demo uses two hackathons with different rubrics and shows all four paths: finalised in round 1, finalised in round 2, manual review, and held for plagiarism with no LLM call. It also shows a rubric change and a downloaded TXT and PDF report.
- Every screen matches section 6.1 and its screenshots have been checked at all three sizes.
- The README covers setup, environment variables, roles, backup and restore, and how to replace a leaked key.

Accuracy matters more than speed. Check your work against this prompt at the end of each phase and tell me about anything missing.

**Start now with the plan from section 0, step 1.**
