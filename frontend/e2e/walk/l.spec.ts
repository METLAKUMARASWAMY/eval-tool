import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "@playwright/test";
import { type Hack, Person, actual, admin, db, evaluated, expect, expected, hackathon, inside, logs, one, person, proof, review, shot } from "./walk";
import { project, zip } from "./zip";

let boss: Person, viewer: Person, inn: Person, out: Person, h: Hack, other: Hack, ids: Record<string, string>, foreign: Record<string, string>, file: string, match: string;
const EVIL = '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>';
test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  boss = await admin(browser);
  [h, other] = [await hackathon(boss, "L own"), await hackathon(boss, "L other")];
  const up = await boss.api("POST", "/problem-files", Buffer.from(`${EVIL} a statement`), { "x-file-name": encodeURIComponent(`${EVIL.slice(0, 40)}.txt`), "content-type": "application/octet-stream" });
  file = (await up.json()).id;
  await expect.poll(async () => (await boss.json(`/problem-files?id=${file}`))[0].state).toBe("READY");
  await boss.json(`${h.base}/problem`, "PUT", { text: `# Task ${EVIL}\n\n| a | b |\n| --- | --- |\n| ${EVIL} | 1 |`, files: [file], confirmed: true });
  ids = await evaluated(boss, h, { [`Evil ${EVIL}`]: zip({ "README.md": "fake-judges: A=70,70 B=85,85", "main.py": Array.from({ length: 30 }, (_, i) => `evil_${i} = '${EVIL}'`).join("\n"), [`${EVIL.replace(/\//g, "_")}.py`]: `text = '${EVIL}'\n` }), Good: project("goodl", "A=82 B=85"), Held1: project("sames"), Held2: project("sames") });
  foreign = await evaluated(boss, other, { Foreign: project("forei", "A=82 B=85"), F1: project("fsame"), F2: project("fsame") });
  match = (await boss.json(`${h.base}/plagiarism`)).matches[0].id;
  viewer = await person(browser, boss, "VIEWER", "L Viewer", [h.id]);
  inn = await person(browser, boss, "REVIEWER", "L Inside", [h.id]);
  out = await person(browser, boss, "REVIEWER", "L Outside");
  expect((await review(inn, h, ids[`Evil ${EVIL}`]!, [10, 10], [`Reason ${EVIL}`, "ok"], { justification: `Justified ${EVIL} with thirty characters.` })).status()).toBe(201);
});
interface Spec { paths: Record<string, Record<string, unknown>> }

test("L1 Every address as five kinds of people", async ({ browser }) => {
  expected("Without a sign-in 401. Viewer and assigned Reviewer only what their role allows. The unassigned Reviewer gets 404 for everything of a hackathon. No address answers with 500.");
  test.setTimeout(400_000);
  const spec: Spec = JSON.parse(inside("api", ["python", "-c", "import json; from app.main import create_app; print(json.dumps(create_app().openapi()))"]));
  const all = Object.entries(spec.paths).flatMap(([path, ms]) => Object.keys(ms).map((m) => [m.toUpperCase(), path] as const));
  const fill = (p: string) => p.replace("/api/v1", "").replace("{hackathon_id}", h.id).replace("{submission_id}", ids.Good!).replace("{rubric_id}", h.rubric).replace("{file_id}", file).replace("{match_id}", match).replace("{user_id}", out.id).replace("{kind}", "txt").replace("{job_id}", "1");
  const nobody = await browser.newContext();
  const OPEN = new Set(["GET /health", "POST /auth/login"]);
  // GET addresses that more than an Admin may use.
  const VIEWER = [/^\/hackathons$/, /^\/hackathons\/[^/]+$/, /\/(rubrics|submissions|results|results\/csv|dashboard|problem)$/, /\/problem\/files\//, /^\/auth\/me$/, /^\/search$/];
  const REVIEWER = [/\/submissions\/[^/]+(\/(packed|evaluation|reviews|report|report\/txt))?$/, /\/(reviews|starter|starter\/download)$/];
  let n = 0;
  const wrong: string[] = [];
  for (const [method, path] of all) {
    const p = fill(path), key = `${method} ${path.replace("/api/v1", "")}`;
    const none = await nobody.request.fetch(`/api/v1${p}`, { method, data: method === "GET" ? undefined : {} });
    if (!OPEN.has(key) && none.status() !== 401) wrong.push(`${key} without a sign-in: ${none.status()}`);
    n++;
    if (key.startsWith("POST /auth")) continue;
    const query = path.endsWith("/problem-files") ? `?id=${file}` : path.endsWith("/search") ? "?q=team" : "";
    const may = { viewer: VIEWER.some((r) => r.test(p)), reviewer: VIEWER.some((r) => r.test(p)) || REVIEWER.some((r) => r.test(p)) };
    for (const [who, name] of [[viewer, "viewer"], [inn, "reviewer"]] as const) {
      const status = (await who.api(method, p + query, method === "GET" ? undefined : {})).status();
      n++;
      const review = name === "reviewer" && method === "POST" && p.endsWith("/reviews");
      const ok = method === "GET" && (may[name] || p === "/health") ? [200, 404] : review ? [422] : [403];
      if (!ok.includes(status)) wrong.push(`${key} ${name}: ${status}, not ${ok.join("/")}`);
      if (status === 404 && !/starter/.test(p)) wrong.push(`${key} ${name}: 404`);
    }
    const s = (await out.api(method, p + query, method === "GET" ? undefined : {})).status();
    n++;
    if (path.includes("{hackathon_id}") ? s !== 404 : ![403].includes(s) && !(method === "GET" && ["/health", "/hackathons", "/auth/me", "/search"].includes(p))) wrong.push(`${key} unassigned: ${s}`);
    if (method === "GET") { const a = (await boss.api(method, p + query)).status(); n++; if (a !== 200 && !(a === 404 && /starter|calibration/.test(p))) wrong.push(`${key} admin: ${a}`); }
  }
  expect(wrong).toEqual([]);
  actual(`${all.length} addresses, ${n} requests, no surprise.`);
  proof("test_roles: every_endpoint_is_in_the_matrix, endpoint_for_role, every_hackathon_endpoint_hides_other_hackathons");
});

test("L2 Changing an ID never shows another hackathon's data", async () => {
  expected("404 for every project, rubric, match and file of the other hackathon under the own address, for the Reviewer and for the Admin.");
  const theirs = (await boss.json(`${other.base}/plagiarism`)).matches[0].id;
  const s = `${h.base}/submissions/${foreign.Foreign}`;
  const paths = [s, `${s}/packed`, `${s}/evaluation`, `${s}/reviews`, `${s}/report`, `${s}/report/txt`, `${s}/report/pdf`, `${h.base}/problem/files/${foreign.Foreign}`];
  const seen: string[] = [];
  for (const p of paths) for (const who of [inn, boss]) { expect((await who.api("GET", p)).status(), p).toBe(404); seen.push(p); }
  for (const [m, p, d] of [["GET", `${h.base}/plagiarism/${theirs}/code`], ["GET", `${s}/team-report`], ["PUT", `${h.base}/rubrics/${other.rubric}`, { criteria: [] }], ["POST", `${s}/keep`], ["POST", `${s}/decision`, { decision: "CLEAR", reason: "x".repeat(30), match_ids: [theirs] }]] as [string, string, unknown?][]) { expect((await boss.api(m, p, d)).status(), p).toBe(404); seen.push(p); }
  expect((await inn.api("GET", other.base)).status()).toBe(404);
  await inn.page.goto(`/h/${other.id}/projects/${foreign.Foreign}`);
  await expect(inn.page.getByText("It does not exist, or you do not have access to it.")).toBeVisible();
  await inn.page.goto(`/h/${h.id}/projects/${foreign.Foreign}`);
  await expect(inn.page.getByText("It does not exist, or you do not have access to it.")).toBeVisible();
  actual(`${seen.length + 1} requests refused with 404. Both pages say that it does not exist or is not allowed.`);
});

test("L3 A Viewer gets no code, judge details or plagiarism information", async () => {
  expected("Nothing of the kind in any reply a Viewer can get, and nothing on the screen. The held team looks like a waiting one.");
  let bytes = 0;
  const secret = /judge|openai|qwen|similar|plagiar|hold|duplicate|disqualif|gap|deduction|evidence|def run|goodl_1|zip_sha|fingerprint|budget|cost|token|SCORE_GAP|flags|justif/i;
  for (const p of [h.base, `${h.base}/submissions?page_size=100`, `${h.base}/results?page_size=100`, `${h.base}/results/csv`, `${h.base}/dashboard`, `${h.base}/problem`, `${h.base}/rubrics`, "/hackathons", "/auth/me"]) {
    const reply = await viewer.api("GET", p);
    expect(reply.status(), p).toBe(200);
    const text = await reply.text();
    bytes += text.length;
    expect(secret.exec(text)?.[0], p).toBeUndefined();
  }
  const seen: string[] = [];
  viewer.page.on("response", async (r) => { if (r.url().includes("/api/v1/hackathons/")) seen.push(await r.text().catch(() => "")); });
  for (const p of ["dashboard", "problem", "projects", "results", "rubric"]) {
    await viewer.page.goto(`/h/${h.id}/${p}`);
    await expect(viewer.page.locator("h1")).toBeVisible();
    await viewer.page.waitForTimeout(700);
    expect(await viewer.page.locator("body").innerText()).not.toMatch(/Judge [AB]|on hold|similar|plagiar|disqualified/i);
  }
  for (const s of seen) expect(secret.exec(s)?.[0]).toBeUndefined();
  await viewer.page.goto(`/h/${h.id}/projects`);
  await expect(viewer.page.getByRole("row", { name: /Held1/ })).toContainText("Queued");
  await shot(viewer.page, "L3-viewer");
  actual(`${bytes} characters in 9 replies and ${seen.length} replies of 5 pages searched. Nothing private.`);
  proof("test_results: a_viewer_gets_nothing_private_from_any_new_address, a_viewer_cannot_find_out_scores_by_sorting_or_filtering");
});

test("L4 Script text is shown as text and never runs", async () => {
  expected("Script text in the team name, a file name, code, the answer of the judges, reasons, the statement and a file of it appears as text on 11 pages. No script runs and no element is made from it.");
  const { page } = boss;
  const id = ids[`Evil ${EVIL}`]!;
  // The fake judges quote lines of the project, so their answer has the script text as well.
  expect(JSON.stringify(db(`SELECT deductions, strengths FROM criterion_scores c JOIN model_runs r ON r.id = c.run_id WHERE r.submission_id = '${id}'`))).toContain("window.hacked=1");
  let shown = 0;
  for (const p of ["dashboard", "projects", `projects/${id}`, `projects/${id}/report`, "results", "reviews", `reviews/${id}`, "problem", "setup", "plagiarism", "queue"]) {
    await page.goto(`/h/${h.id}/${p}`);
    await expect(page.locator("h1")).toBeVisible();
    await page.waitForTimeout(600);
    if (p === "problem") { await page.getByRole("button", { name: /^Preview/ }).click(); await page.waitForTimeout(400); }
    if (p === `projects/${id}`) { await page.getByRole("button", { name: "Show packed project" }).click(); await page.waitForTimeout(600); }
    expect(await page.evaluate(() => (window as unknown as { hacked?: number }).hacked), p).toBeUndefined();
    expect(await page.locator("img[src='x'], main script").count(), p).toBe(0);
    if ((await page.locator("body").innerText()).includes("window.hacked=1")) shown++;
  }
  await page.goto("/audit");
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
  expect(shown).toBeGreaterThanOrEqual(8);
  await page.goto(`/h/${h.id}/projects/${id}`);
  await shot(page, "L4-script");
  actual(`Visible as text on ${shown} pages, run on none.`);
});

test("L5 Rate limits, CORS, CSRF, cookies and headers", async ({ browser }) => {
  expected("A foreign origin gets no permission. A change without the CSRF value or from another site is refused. The token cookies are HttpOnly, Secure and Strict. All security headers are there.");
  const cookies = (await boss.context.cookies()).filter((c) => c.name.endsWith("_token"));
  expect(cookies.filter((c) => c.httpOnly).map((c) => c.name).sort()).toEqual(["access_token", "refresh_token"]);
  expect(cookies.every((c) => c.secure && c.sameSite === "Strict")).toBe(true);
  const send = (headers: Record<string, string>) => boss.context.request.fetch("/api/v1/queue/resume", { method: "POST", headers });
  const csrf = cookies.find((c) => c.name === "csrf_token")!.value;
  const codes = [await send({}), await send({ "x-csrf-token": "wrong" }), await send({ "x-csrf-token": csrf, origin: "https://evil.example" }), await send({ "x-csrf-token": csrf })].map((r) => r.status());
  expect(codes).toEqual([403, 403, 403, 204]);
  const foreign2 = await (await browser.newContext()).request.fetch("/api/v1/health", { headers: { origin: "https://evil.example" } });
  expect(foreign2.headers()["access-control-allow-origin"]).toBeUndefined();
  for (const p of ["/", "/api/v1/health"]) {
    const got = (await boss.context.request.get(p)).headers();
    expect(got["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(got["content-security-policy"]).not.toMatch(/unsafe-(inline|eval)/);
    for (const name of ["strict-transport-security", "x-content-type-options", "referrer-policy", "permissions-policy"]) expect(got[name], `${p} ${name}`).toBeTruthy();
  }
  // This copy has high limits, so that the checks do not block each other. The real limits are checked at the end of scripts/test-app.sh.
  const real = readFileSync(new URL("../../../scripts/smoke-test.sh", import.meta.url), "utf8");
  expect(real).toContain("6th login in a minute refused");
  actual(`Codes without, wrong, foreign and right: ${codes.join(", ")}. Real rate limits: scripts/test-app.sh and the backend tests.`);
  proof("test_http: 101st_request_in_a_minute_gets_429, cors_allows_only_our_origin, test_auth: sixth_login_in_a_minute_gets_429, csrf_and_origin_are_checked, test_uploads: upload_rate_limit");
});

test("L6 No secret in the code, the history, logs, the website or error messages", async () => {
  expected("gitleaks finds nothing in the whole history and the working files. None of the 5 secrets of this copy and no password is in a log, a file of the website or an error message.");
  test.setTimeout(300_000);
  const root = new URL("../../../", import.meta.url).pathname;
  const history = execFileSync("./scripts/scan-secrets.sh", ["history"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const env = readFileSync(process.env.WALK_ENV!, "utf8").split("\n").filter((l) => /PASSWORD|SECRET/.test(l)).map((l) => l.split("=")[1]!);
  expect(env).toHaveLength(4);
  const secrets = [...env, boss.password, viewer.password, inn.password, ...(await boss.context.cookies()).filter((c) => c.httpOnly).map((c) => c.value)];
  const all = ["api", "worker", "web", "db", "fake-llm"].map(logs).join("\n");
  const site = inside("web", ["sh", "-c", "cat $(find /usr/share/nginx/html -type f)"]);
  const errors = (await Promise.all([boss.api("GET", "/none"), boss.api("POST", "/hackathons", { name: 1 }), boss.api("GET", `${h.base}/submissions/not-an-id`), boss.api("GET", "/users?page=x")]).then((r) => Promise.all(r.map((x) => x.text())))).join("\n");
  for (const s of secrets) for (const [name, text] of [["logs", all], ["website", site], ["errors", errors]] as const) expect(text.includes(s), name).toBe(false);
  expect(errors).not.toMatch(/Traceback|File "|sqlalchemy|psycopg|\/srv\//i);
  expect(site).not.toMatch(/BEGIN (RSA|OPENSSH)|sk-or-|AKIA[0-9A-Z]{16}/);
  expect(site).not.toContain("sourceMappingURL");
  actual(`gitleaks: ${/no leaks found/.test(history) ? "no leaks found" : "exit 0"}. ${secrets.length} secrets searched in ${all.length + site.length + errors.length} characters.`);
  proof("test_auth: secrets_never_reach_logs_errors_or_audit");
  void one;
});
