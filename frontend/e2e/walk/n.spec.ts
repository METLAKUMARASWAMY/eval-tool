import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { type Page, test } from "@playwright/test";
import { criterion } from "../helpers";
import { checks } from "./fg";
import { Person, REASON, actual, admin, adminEmail, adminPassword, db, expect, expected, one, person, proof, shot, signIn } from "./walk";
import { project } from "./zip";

/** Everything here is done on the screen, as a person would. The database is only read. */
/** Each file has its own folder, because N6 uploads two different files with the same name at the same time. */
const file = (name: string, data: Buffer) => { const folder = mkdtempSync(`${tmpdir()}/walk-n-`); writeFileSync(`${folder}/${name}.zip`, data); return `${folder}/${name}.zip`; };
/** Signs in and waits, because opening the next page too early would stop the sign-in. */
const enter = async (page: Page) => { await signIn(page, adminEmail, adminPassword); await expect(page.getByRole("button", { name: "New hackathon" })).toBeVisible(); };
const nav = async (page: Page, label: string) => { await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: label, exact: true }).click(); await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(label); };
const status = async (page: Page, team: string) => page.getByRole("row").filter({ has: page.getByRole("link", { name: team, exact: true }) });

async function create(page: Page, name: string, marks: Record<string, string>, statement = "Build something that helps people.") {
  await page.goto("/");
  await page.getByRole("button", { name: "New hackathon" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByRole("textbox", { name: "Problem statement" }).fill(statement);
  await page.getByRole("checkbox", { name: /I have read this text/ }).check();
  await page.getByRole("button", { name: "Create hackathon" }).click();
  await rubric(page, marks);
  await nav(page, "Setup");
  await page.getByRole("button", { name: "Open for uploads" }).click();
  await expect(page.getByRole("button", { name: "Close submissions" })).toBeVisible();
  return new URL(page.url()).pathname.split("/")[2]!;
}
async function rubric(page: Page, marks: Record<string, string>, again = 0) {
  await page.getByRole("button", { name: "New version" }).first().click();
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  let n = 0;
  for (const [k, v] of Object.entries(marks)) await criterion(page, ++n, k, v);
  await page.getByRole("button", { name: "Activate" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Activate" }).click();
  if (again) { await page.getByRole("dialog").getByRole("textbox").fill(REASON); await page.getByRole("button", { name: `Activate and evaluate ${again} projects again` }).click(); await expect(page.getByRole("dialog")).toHaveCount(0); }
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
}
async function upload(page: Page, projects: Record<string, Buffer>) {
  await nav(page, "Upload");
  const names = Object.keys(projects);
  await page.locator("input[type=file]").setInputFiles(names.map((n) => file(n, projects[n]!)));
  await page.getByRole("button", { name: `Upload ${names.length} project${names.length > 1 ? "s" : ""}` }).click();
  await expect(page.getByText(new RegExp(`^${names.length} uploaded`))).toBeVisible({ timeout: 60_000 });
}
async function close(page: Page) {
  await nav(page, "Setup");
  await page.getByRole("button", { name: "Close submissions" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close submissions" }).click();
  await expect(page.getByText(/^Closed/)).toBeVisible();
}
async function start(page: Page) {
  await nav(page, "Queue");
  await page.getByRole("button", { name: "Start evaluation" }).click({ timeout: 90_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
async function shows(page: Page, team: string, text: string) { await nav(page, "Projects"); await expect(await status(page, team)).toContainText(text, { timeout: 90_000 }); }
async function board(page: Page) {
  await nav(page, "Results");
  await page.getByText("Leaderboard", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  await page.waitForTimeout(600);
  return page.getByRole("row").evaluateAll((r) => r.slice(1).map((x) => [...x.querySelectorAll("td")].slice(0, 4).map((c) => (c as HTMLElement).innerText.trim())).map((c) => `${c[0]} ${c[1]} ${c[3]}`));
}
async function files(page: Page, id: string, team: string) {
  await nav(page, "Projects");
  await page.getByRole("link", { name: team, exact: true }).click();
  await page.getByRole("link", { name: "Open report" }).click();
  await expect(page.getByRole("article")).toBeVisible();
  const got: number[] = [];
  for (const kind of ["PDF", "TXT"]) { const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: `Download ${kind}` }).click()]); const { statSync } = await import("node:fs"); got.push(statSync(await d.path()).size); }
  expect(Math.min(...got)).toBeGreaterThan(500);
  void id;
  return page.getByRole("article").innerText();
}

let page: Page, id: string;
const find = (team: string) => one<{ id: string }>(`SELECT id FROM submissions WHERE hackathon_id = '${id}' AND team_name = '${team}'`).id;
test("N1 Clean project: upload, automatic score, report, leaderboard", async ({ browser }) => {
  expected("Clean gets 85.0 without a person, has a report as PDF and TXT, and stands on the leaderboard. This hackathon also has the projects of N2 to N4.");
  test.setTimeout(400_000);
  page = await (await browser.newContext()).newPage();
  await enter(page);
  id = await create(page, `Journeys ${crypto.randomUUID().slice(0, 4)}`, { "Working product": "60", "Code quality": "40" });
  await upload(page, { clean: project("jclean", "A=82 B=85"), second: project("jsecond", "A=78,80 B=85,83"), third: project("jthird", "A=70,71 B=85,84"), river: project("jriver", "A=74 B=76"), copy: project("jriver", "A=74 B=76") });
  await close(page);
  await nav(page, "Plagiarism");
  await expect(page.getByText("Same files")).toBeVisible({ timeout: 90_000 });
  await start(page);
  await shows(page, "Clean", "85.0");
  expect(await files(page, id, "Clean")).toContain("85.0 of 100");
  await shot(page, "N1-report", true);
  expect((await board(page)).join("; ")).toContain("Clean 85.0");
  expect(checks(find("Clean"))).toEqual([expect.objectContaining({ round: 1, a: 82, b: 85, final: 85 })]);
  actual("85.0, automatic, both files downloaded, on the leaderboard.");
});

test("N2 The second round succeeds", async () => {
  expected("Second: 78 and 85, then 80 and 83. Final 83.0, automatic.");
  await shows(page, "Second", "83.0");
  await page.getByRole("link", { name: "Second", exact: true }).click();
  await expect(page.getByText(/In round 2 they were 3.0 marks apart, so the higher score of round 2 counts/)).toBeVisible();
  await shot(page, "N2-second", true);
  expect(checks(find("Second")).map((c) => [c.a, c.b, c.final])).toEqual([[78, 85, null], [80, 83, 83]]);
  expect((await board(page)).join("; ")).toContain("Second 83.0");
  actual("83.0 after round 2. The page explains it.");
});

test("N3 The second round fails, a person decides", async () => {
  expected("Third: 13 marks apart in round 2. A reviewer gives 77.5 with reasons. TXT and PDF exist, and the leaderboard has the new place.");
  await shows(page, "Third", "Needs review");
  await nav(page, "Review queue");
  await page.getByRole("link", { name: "Review Third", exact: true }).click();
  const form = page.getByRole("form", { name: "Final marks" });
  await form.getByText("Judge B", { exact: true }).click();
  await form.getByLabel("Working product", { exact: true }).fill("45.5");
  await form.getByLabel("Reason for this mark: Working product").fill("The export does not work.");
  await form.getByLabel("Code quality", { exact: true }).fill("32");
  await form.getByLabel("Reason for this mark: Code quality").fill("Two functions are never used.");
  await form.getByLabel("Overall justification").fill("I ran through the code and agree more with Judge B.");
  await form.getByRole("button", { name: "Submit review" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit review" }).click();
  await expect(page.getByRole("article")).toContainText("77.5 of 100");
  const text = await files(page, id, "Third");
  for (const t of ["The export does not work.", "Two functions are never used.", "Round 2", "Walk Admin"]) expect(text).toContain(t);
  await shot(page, "N3-report", true);
  expect((await board(page)).join("; ")).toBe("1 Clean 85.0; 2 Second 83.0; 3 Third 77.5");
  actual("77.5 with two reasons, both files downloaded, rank 3.");
});

test("N4 A copied project: one team cleared and scored, the other disqualified", async () => {
  expected("River is cleared, evaluated and gets 76.0. Copy is disqualified without a request and without a place.");
  await nav(page, "Plagiarism");
  await page.getByRole("link", { name: /^Compare/ }).click();
  for (const [team, choice, state] of [["River", /^Clear/, "Cleared"], ["Copy", /^Disqualify/, "Disqualified"]] as const) {
    const box = page.getByRole("region", { name: `Decision for ${team}` });
    await box.getByLabel(choice).check();
    await box.getByLabel("Reason").fill("They showed us the history of the work from the event.");
    await box.getByRole("button", { name: /^Save decision/ }).click();
    await expect(box.getByText(state).first()).toBeVisible();
  }
  await shot(page, "N4-decisions", true);
  await shows(page, "River", "76.0");
  await expect(await status(page, "Copy")).toContainText("Disqualified");
  expect(await board(page)).toEqual(["1 Clean 85.0", "2 Second 83.0", "3 Third 77.5", "4 River 76.0"]);
  expect(one<{ n: number }>(`SELECT count(*) n FROM llm_usage WHERE submission_id = '${find("Copy")}'`).n).toBe(0);
  actual("River 76.0 on rank 4. Copy: 0 requests, no score, no place.");
});

test("N5 The rubric changes in the middle", async () => {
  expected("After the new version all 4 clean projects are marked again. The review no longer counts. The leaderboard has only version 2.");
  test.setTimeout(300_000);
  await nav(page, "Rubric");
  await rubric(page, { "Working product": "50", "Code quality": "30", Idea: "20" }, 4);
  await shows(page, "River", "76.0");
  await shows(page, "Third", "Needs review");
  await expect.poll(async () => (await board(page)).join("; "), { timeout: 60_000 }).toBe("1 Clean 85.0; 2 Second 83.0; 3 River 76.0");
  await expect(page.getByText(/rubric version 2/)).toBeVisible();
  await shot(page, "N5-board");
  const v = db<{ v: number; n: number }>(`SELECT r.version v, count(*) n FROM verifications x JOIN rubrics r ON r.id = x.rubric_id JOIN submissions s ON s.id = x.submission_id WHERE s.hackathon_id = '${id}' AND x.superseded_at IS NULL GROUP BY 1`);
  expect(v.map((x) => x.v)).toEqual([2]);
  expect(one<{ why: string }>(`SELECT superseded_why why FROM manual_reviews WHERE submission_id = '${find("Third")}'`).why).toBe("WITHDRAWN");
  await expect(await (async () => { await nav(page, "Projects"); return status(page, "Copy"); })()).toContainText("Disqualified");
  actual("4 projects marked again with version 2, Third needs a new review, Copy stays disqualified.");
});

test("N6 Two hackathons at the same time do not mix", async ({ browser }) => {
  expected("Two hackathons run in parallel with other rubrics and statements. Each project is marked only with its own. Each Reviewer sees only the own one. The team name Alpha is in both, with other scores.");
  test.setTimeout(400_000);
  const boss: Person = await admin(browser);
  const two = await (await browser.newContext()).newPage();
  await enter(two);
  const tag = crypto.randomUUID().slice(0, 4);
  const one1 = await create(page, `North ${tag}`, { Bridge: "70", Speed: "30" }, "NORTH statement.");
  const two2 = await create(two, `South ${tag}`, { Boat: "40", Water: "35", Wind: "25" }, "SOUTH statement.");
  const [alphaN, alphaS] = [project("nalpha", "A=60 B=61"), project("nalpha", "A=90 B=91")];
  await Promise.all([upload(page, { alpha: alphaN, north: project("nnorth", "A=82 B=85") }), upload(two, { alpha: alphaS, south: project("nsouth", "A=70 B=71") })]);
  // Two files with the same name at the same moment: each hackathon has exactly the bytes that were sent to it.
  for (const [hack, sent] of [[one1, alphaN], [two2, alphaS]] as const) expect(one<{ sha: string }>(`SELECT zip_sha256 sha FROM submissions WHERE hackathon_id = '${hack}' AND team_name = 'Alpha'`).sha).toBe(createHash("sha256").update(sent).digest("hex"));
  await close(page); await close(two);
  await start(page); await start(two);
  await shows(page, "Alpha", "61.0"); await shows(two, "Alpha", "91.0");
  await shows(page, "North", "85.0"); await shows(two, "South", "71.0");
  expect([await board(page), await board(two)]).toEqual([["1 North 85.0", "2 Alpha 61.0"], ["1 Alpha 91.0", "2 South 71.0"]]);
  const mixed = db<{ h: string; c: string }>(`SELECT DISTINCT s.hackathon_id h, c.name c FROM criterion_scores x JOIN model_runs r ON r.id = x.run_id JOIN submissions s ON s.id = r.submission_id JOIN rubric_criteria c ON c.id = x.criterion_id WHERE s.hackathon_id IN ('${one1}', '${two2}')`);
  expect(mixed.filter((m) => m.h === one1).map((m) => m.c).sort()).toEqual(["Bridge", "Speed"]);
  expect(mixed.filter((m) => m.h === two2).map((m) => m.c).sort()).toEqual(["Boat", "Water", "Wind"]);
  // The same code in two hackathons is no match, because projects are compared only inside one.
  expect(one<{ n: number }>(`SELECT count(*) n FROM plagiarism_matches WHERE hackathon_id IN ('${one1}', '${two2}')`).n).toBe(0);
  const [rn, rs] = [await person(browser, boss, "REVIEWER", "Nora North", [one1]), await person(browser, boss, "REVIEWER", "Sam South", [two2])];
  for (const [who, own, not, name] of [[rn, one1, two2, "South"], [rs, two2, one1, "North"]] as const) {
    await who.page.goto("/");
    await expect(who.page.getByRole("link", { name: `${name} ${tag}` })).toHaveCount(0);
    expect((await who.api("GET", `/hackathons/${not}/results`)).status()).toBe(404);
    expect((await who.api("GET", `/hackathons/${own}/results`)).status()).toBe(200);
  }
  await shot(two, "N6-south");
  actual("North: 85.0 and 61.0. South: 91.0 and 71.0. Files, criteria, scores and access are separate.");
  proof("test_judging: each_hackathon_is_marked_with_its_own_rubric");
});
