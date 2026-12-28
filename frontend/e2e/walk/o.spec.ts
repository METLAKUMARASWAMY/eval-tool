import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { type Page, test } from "@playwright/test";
import { type Hack, Person, SHOTS, actual, admin, answers, compose, container, db, evaluated, expect, expected, force, hackathon, inside, one, person, proof, send, shot } from "./walk";
import { project } from "./zip";

let boss: Person, rita: Person, vera: Person, mine: Hack, other: Hack, ids: Record<string, string>, word: string;
test.beforeAll(async ({ browser }) => {
  boss = await admin(browser);
  word = `Zq${crypto.randomUUID().slice(0, 5)}`; // Only this section has teams with this word.
  mine = await hackathon(boss, `${word} Mine`);
  other = await hackathon(boss, `${word} Secret`);
  ids = await evaluated(boss, mine, { [`${word} Ant`]: project(`ant${word}`, "A=82 B=85"), [`${word} Held`]: project(`held${word}`), [`${word} Copy`]: project(`held${word}`), "Percent 100%_x": project(`per${word}`, "A=70,70 B=85,85") });
  await send(boss, other, { [`${word} Hidden`]: project(`hid${word}`) });
  rita = await person(browser, boss, "REVIEWER", "O Reviewer", [mine.id]);
  vera = await person(browser, boss, "VIEWER", "O Viewer", [mine.id]);
});
const open = async (page: Page, words = "") => {
  await page.getByRole("button", { name: "Search hackathons and teams" }).click();
  const field = page.getByRole("dialog").getByRole("searchbox");
  await expect(field).toBeFocused();
  if (words) await field.fill(words);
  return field;
};
const found = (page: Page) => page.getByRole("dialog").getByRole("listitem");
const secrets = () => readFileSync(process.env.WALK_ENV!, "utf8").split("\n").filter((l) => /PASSWORD|SECRET|KEY/.test(l)).map((l) => l.split("=")[1]!);

test("O1 Settings show what the server really uses, and no secret", async () => {
  expected("The page, the API and the API container have the same values. No password, signing key or key of a judge is in the page, the reply or the program of the page.");
  const { page } = boss;
  const bodies: string[] = [];
  page.on("response", async (r) => { if (/\/settings|\/assets\/.*\.js/.test(r.url())) bodies.push(await r.text().catch(() => "")); });
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(page.getByText("Fake server", { exact: true })).toBeVisible();
  const real = JSON.parse(inside("api", ["python", "-c", "import json; from app.core.config import get_settings as g; s=g(); print(json.dumps({'a':s.judge_a_model,'b':s.judge_b_model,'in':float(s.judge_b_price_in),'out':float(s.judge_b_price_out),'zip':s.max_zip_mb,'api':s.rate_limit_api_per_minute,'days':s.refresh_token_days,'round':s.reevaluation_round,'tokens':s.packed_token_limit}))"]));
  const data = await boss.json("/settings");
  expect([data.judges[0].model, data.judges[1].model, data.judges[1].price_in, data.judges[1].price_out, data.uploads.zip_mb, data.sign_in.api_per_minute, data.sign_in.session_days, data.scoring.second_round, data.scoring.project_tokens]).toEqual([real.a, real.b, real.in, real.out, real.zip, real.api, real.days, real.round, real.tokens]);
  const row = (name: string) => page.getByRole("term").filter({ hasText: new RegExp(`^${name}$`) }).locator("xpath=following-sibling::dd");
  for (const [name, value] of [["Largest ZIP", `${real.zip} MB`], ["Requests in a minute", real.api.toLocaleString("en")], ["Sign in again after", `${real.days} days`], ["Longest project", `${real.tokens.toLocaleString("en")} tokens`], ["When the gap is larger", "Second round, then a person"], ["Largest gap between the judges", "5.0 marks"], ["Code of the projects is deleted", "90 days after publishing"]] as const) await expect(row(name), name).toHaveText(value);
  await expect(page.getByText(real.a, { exact: true })).toBeVisible();
  await expect(page.getByText(real.b, { exact: true })).toBeVisible();
  const all = [await page.content(), await (await boss.api("GET", "/settings")).text(), ...bodies].join("\n");
  const hidden = secrets();
  expect(hidden.length).toBeGreaterThanOrEqual(4);
  expect(hidden.filter((s) => all.includes(s))).toEqual([]);
  expect(all).not.toMatch(/postgresql\+?|calibo_app|fake-llm:9000/);
  await expect(page.locator("main").getByRole("textbox")).toHaveCount(0);
  await shot(page, "O1-settings", true);
  actual(`Same values in all three places. ${hidden.length} secrets of this copy were looked for in ${bodies.length} files and replies, none was found.`);
  proof("test_search: settings_show_the_real_values_and_no_secret");
});

test("O2 Only Admins see the settings, and nobody can change them", async () => {
  expected("Reviewer and Viewer: no menu item, a clear text at the address, 403 from the server. Writing: 405, also for an Admin.");
  const seen: number[] = [];
  for (const who of [rita, vera]) {
    await who.page.goto("/settings");
    await expect(who.page.getByText("You do not have access to this page")).toBeVisible();
    await expect(who.page.getByRole("link", { name: "Settings" })).toHaveCount(0);
    seen.push((await who.api("GET", "/settings")).status());
  }
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) seen.push((await boss.api(method, "/settings", { mode: "live" })).status());
  expect(seen).toEqual([403, 403, 405, 405, 405, 405]);
  await shot(vera.page, "O2-viewer");
  actual(`${seen.join(", ")}.`);
  proof("test_roles: endpoint_for_role");
});

test("O3 A changed value in .env is on the page after a restart", async () => {
  expected("With REEVALUATION_ROUND=false, PROBLEM_MAX_PAGES=33 and RATE_LIMIT_UPLOAD_PER_HOUR=77 the page shows the new values, and afterwards the old ones.");
  test.setTimeout(200_000);
  const file = process.env.WALK_ENV!, before = readFileSync(file, "utf8"), { page } = boss;
  try {
    appendFileSync(file, "REEVALUATION_ROUND=false\nPROBLEM_MAX_PAGES=33\nRATE_LIMIT_UPLOAD_PER_HOUR=77\n");
    compose(["up", "-d", "--wait", "api", "worker"]);
    await answers(page);
    await page.goto("/settings");
    await expect(page.getByText("A person decides", { exact: true })).toBeVisible();
    await expect(page.getByText("20 MB, 33 pages")).toBeVisible();
    await expect(page.getByRole("term").filter({ hasText: "ZIP files for each Admin in an hour" }).locator("xpath=following-sibling::dd")).toHaveText("77");
  } finally {
    writeFileSync(file, before);
    compose(["up", "-d", "--wait", "api", "worker"]);
    await answers(page);
  }
  await page.reload();
  await expect(page.getByText("Second round, then a person")).toBeVisible();
  await expect(page.getByText("20 MB, 200 pages")).toBeVisible();
  actual("All three values changed, and changed back.");
});

test("O4 An Admin finds hackathons and teams, and a click opens them", async () => {
  expected("All hackathons and teams with the word, as many as in the database, with the right status. The links open the project and the hackathon.");
  const { page } = boss;
  await page.goto("/usage"); // The search is on every page, also outside a hackathon.
  await open(page, word.toLowerCase());
  const names = db<{ n: string }>(`SELECT name n FROM hackathons WHERE name ILIKE '%${word}%'`).length;
  const teams = one<{ n: number }>(`SELECT count(DISTINCT (hackathon_id, team_key)) n FROM submissions WHERE team_key LIKE '%${word.toLowerCase()}%'`).n;
  expect([names, teams]).toEqual([2, 4]);
  await expect(page.getByText(`${names + teams} found`)).toBeVisible();
  await expect(found(page)).toHaveCount(names + teams);
  await expect(found(page).filter({ hasText: `${word} Held` })).toContainText("On hold");
  await expect(found(page).filter({ hasText: `${word} Ant` })).toContainText("Auto-finalised");
  await shot(page, "O4-search");
  await found(page).filter({ hasText: `${word} Ant` }).getByRole("link").click();
  await expect(page.getByRole("heading", { name: `${word} Ant`, level: 1 })).toBeVisible();
  expect(page.url()).toContain(`/h/${mine.id}/projects/${ids[`${word} Ant`]}`);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await open(page, `${word} Secret`);
  await found(page).getByRole("link", { name: new RegExp(`^${word} Secret`) }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Dashboard");
  expect(page.url()).toContain(`/h/${other.id}/dashboard`);
  actual(`${names} hackathons and ${teams} teams, the same as in the database. Both links opened the right page.`);
  proof("test_search: an_admin_finds_everything");
});

test("O5 Reviewers and Viewers find only what they may see", async () => {
  expected("Nothing of the other hackathon, not even in the totals. A Viewer never sees that a project is on hold. After losing access, nothing is found.");
  const seen: string[] = [];
  for (const [who, held] of [[rita, "On hold"], [vera, "Queued"]] as const) {
    const { page } = who, bodies: string[] = [];
    page.on("response", async (r) => { if (r.url().includes("/api/v1/search")) bodies.push(await r.text()); });
    await page.goto("/");
    await open(page, word);
    await expect(page.getByText("4 found")).toBeVisible();
    await expect(found(page).filter({ hasText: `${word} Held` })).toContainText(held);
    await shot(page, `O5-${held === "Queued" ? "viewer" : "reviewer"}`);
    await page.getByRole("dialog").getByRole("searchbox").fill("Hidden");
    await expect(page.getByText("Nothing has this name, or you do not have access to it.")).toBeVisible();
    await expect.poll(() => bodies.length).toBeGreaterThan(1);
    expect(bodies.join()).not.toMatch(new RegExp(`Secret|${word} Hidden|${other.id}`));
    if (who === vera) expect(bodies.join()).not.toMatch(/HOLD|DISQUALIFIED|reason|score|file/i);
    seen.push(`${who === vera ? "Viewer" : "Reviewer"}: 4 of 6, the held team as "${held}"`);
  }
  // A Viewer has no page for one project, so the list opens with this team.
  await vera.page.getByRole("dialog").getByRole("searchbox").fill("100%_x");
  await found(vera.page).getByRole("link").click();
  await expect(vera.page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
  await expect(vera.page.getByRole("row")).toHaveCount(2);
  await expect(vera.page.getByRole("row").nth(1)).toContainText("Percent 100%_x");
  // The field on the page follows a second search while the page is open.
  await open(vera.page, `${word} Ant`);
  await found(vera.page).getByRole("link").first().click();
  await expect(vera.page.getByRole("search").getByLabel("Team")).toHaveValue(`${word} Ant`);
  await expect(vera.page.getByRole("row").nth(1)).toContainText(`${word} Ant`);
  await boss.json(`/hackathons/${mine.id}/members/${rita.id}`, "DELETE");
  expect(await rita.json(`/search?q=${word}`)).toEqual({ hackathons: [], hackathons_total: 0, teams: [], teams_total: 0 });
  await boss.json(`/hackathons/${mine.id}/members/${rita.id}`, "PUT");
  actual(`${seen.join(". ")}. After losing access: nothing.`);
  proof("test_search: members_find_only_their_own_hackathons, a_viewer_gets_no_trace_of_a_hold_or_a_copy, access_ends_at_once");
});

test("O6 The search works with the keyboard, with odd signs and without a connection", async () => {
  expected("Open, type, reach a result and open it with keys only. HTML and quotes are plain text. An error is explained and can be tried again. Only the first 8 are shown, with the real total.");
  const { page } = boss;
  await page.goto("/");
  await page.getByRole("button", { name: "Search hackathons and teams" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Results appear as you type.")).toBeVisible();
  await page.keyboard.type(`${word} Ant`);
  await expect(page.getByText("1 found")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(found(page).getByRole("link")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: `${word} Ant`, level: 1 })).toBeVisible();
  const field = await open(page);
  for (const odd of ["<img src=x onerror=alert(1)>", "' OR 1=1 --", "\\", "..", "😀"]) { await field.fill(odd); await expect(page.getByText("Nothing has this name, or you do not have access to it."), odd).toBeVisible(); }
  await field.fill("%");
  await expect(found(page).filter({ hasText: "Percent 100%_x" }).first()).toBeVisible();
  await field.fill("team");
  const total = one<{ n: number }>("SELECT count(DISTINCT (hackathon_id, team_key)) n FROM submissions WHERE team_key LIKE '%team%'").n;
  if (total > 8) await expect(page.getByText(`Teams, first 8 of ${total}`)).toBeVisible();
  await page.route("**/api/v1/search?*", (r) => r.abort());
  await field.fill(`${word} H`);
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("We could not reach the server.", { timeout: 20_000 });
  await shot(page, "O6-error");
  await page.unrouteAll();
  await page.getByRole("dialog").getByRole("button", { name: "Try again" }).click();
  await expect(found(page).filter({ hasText: `${word} Held` })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Search hackathons and teams" })).toBeFocused();
  actual(`All of it worked. "team" has ${total} teams in the database, and 8 were listed.`);
  proof("test_search: signs_are_plain_text, only_the_first_eight_with_the_real_total");
});

test("O7 Settings and search look right at three sizes, light and dark", async () => {
  expected("12 pictures without sideways scrolling, accessibility problems or errors in the console.");
  test.setTimeout(300_000);
  const { page } = boss, bad: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_FAILED/.test(m.text())) bad.push(m.text()); });
  for (const colorScheme of ["light", "dark"] as const) for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto("/settings");
    await expect(page.getByText("Largest ZIP")).toBeVisible();
    for (const name of ["settings", "search"]) {
      if (name === "search") { await open(page, word); await expect(page.getByText("6 found")).toBeVisible(); }
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${SHOTS}/O7-${name}-${width}-${colorScheme}.png`, fullPage: name === "settings" });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 0) bad.push(`${name} ${width}: ${over}px too wide`);
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      bad.push(...violations.map((v) => `${name} ${width} ${colorScheme}: ${v.id} ${v.nodes[0]!.target}`));
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: null, reducedMotion: null });
  expect(bad).toEqual([]);
  actual("12 pictures in shots/O7-*, no problem.");
  proof("shots/O7-*");
});

test("O8 The code of the projects is deleted 90 days after publishing, and the results stay", async () => {
  expected("After 89 days everything is there. After 90 days the worker deletes the ZIP files and the code. The score, the report and the other hackathon stay, and the pages explain it.");
  test.setTimeout(200_000);
  const h = await hackathon(boss, "O8");
  const made = await evaluated(boss, h, { Ant: project(`one${word}`, "A=82 B=85"), Bee: project(`two${word}`, "A=80 B=81") });
  force(`SET session_replication_role = replica; UPDATE model_runs r SET mode = 'live' FROM submissions s WHERE s.id = r.submission_id AND s.hackathon_id = '${h.id}'; UPDATE hackathons SET evaluation_setup = evaluation_setup || '{"mode": "live"}' WHERE id = '${h.id}'`);
  const { page } = boss;
  await page.goto(`/h/${h.id}/publish`);
  await page.getByRole("button", { name: "Publish results" }).click();
  await expect(page.getByRole("dialog")).toContainText("The ZIP files and the code of the projects are deleted 90 days later.");
  await page.getByRole("dialog").getByRole("button", { name: "Publish results" }).click();
  await expect(page.getByText(/are deleted 90 days after publishing, on /)).toBeVisible();
  const names = db<{ n: string }>(`SELECT stored_name n FROM submissions WHERE hackathon_id = '${h.id}'`).map((r) => r.n);
  const stored = () => inside("worker", ["ls", "/data/uploads"]).split("\n");
  const code = () => one<{ n: number }>(`SELECT count(*) n FROM packed_files p JOIN submissions s ON s.id = p.submission_id WHERE s.hackathon_id = '${h.id}'`).n;
  const report = async () => (await (await boss.api("GET", `${h.base}/submissions/${made.Ant}/report/pdf`)).body()).toString("base64");
  const before = await report(), files = stored().length;
  const published = (days: number) => { force(`UPDATE hackathons SET published_at = now() - interval '${days} days' WHERE id = '${h.id}'`); container("restart", "worker"); };
  published(89);
  await expect.poll(() => inside("worker", ["sh", "-c", "test -f /tmp/worker-alive && echo yes || true"]).trim(), { timeout: 30_000 }).toBe("yes");
  await page.waitForTimeout(5000); // The worker looks right after its start, and then every hour.
  expect(names.filter((n) => stored().includes(n))).toHaveLength(2);
  expect(code()).toBe(2);
  published(91);
  await expect.poll(code, { timeout: 60_000 }).toBe(0);
  expect(names.filter((n) => stored().includes(n))).toEqual([]);
  expect(stored()).toHaveLength(files - 2);
  expect(await report()).toBe(before);
  await page.goto(`/h/${h.id}/projects/${made.Ant}`);
  await expect(page.getByText(/The ZIP file and the code were deleted on .*, 90 days after publishing/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Evaluation" })).toContainText("85.0");
  await expect(page.getByRole("button", { name: /main\.py/ })).toHaveCount(0);
  await expect(page.getByText(/main\.py/).first()).toBeAttached();
  await shot(page, "O8-project", true);
  await page.goto(`/h/${h.id}/publish`);
  await expect(page.getByText(/The ZIP files and the code of the projects were deleted on/)).toBeVisible();
  await page.goto("/audit");
  await expect(page.locator("main").getByText("Deleted old project code", { exact: true }).locator("visible=true").first()).toBeVisible();
  expect((await boss.json("/audit/verify")).problems).toEqual([]);
  expect((await boss.api("GET", `${mine.base}/submissions/${ids[`${word} Ant`]}/packed`)).status()).toBe(200);
  actual("89 days: 2 files and 2 packed projects. 91 days: none. The PDF report is the same file, and the other hackathon still has its code.");
  proof("test_retention: 5 tests");
});
