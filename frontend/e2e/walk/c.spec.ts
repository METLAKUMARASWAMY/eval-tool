import { type Page, test } from "@playwright/test";
import { criterion } from "../helpers";
import { CRITERION, Person, REASON, actual, admin, db, evaluated, expect, expected, force, hackathon, idle, one, person, proof, shot } from "./walk";
import { project } from "./zip";

let boss: Person;
test.beforeAll(async ({ browser }) => { boss = await admin(browser); });
const stored = (rubric: string) => db<{ name: string; m: number; low: string }>(`SELECT name, max_marks::float m, low FROM rubric_criteria WHERE rubric_id = '${rubric}' ORDER BY position`);
const rubrics = (h: string) => db<{ id: string; version: number; status: string }>(`SELECT id, version, status FROM rubrics WHERE hackathon_id = '${h}' ORDER BY version`);
const empty = async (name: string) => (await boss.json("/hackathons", "POST", { name: `${name} ${crypto.randomUUID().slice(0, 4)}`, problem_statement: "Build it.", confirmed: true })).id as string;
const FOUR = { "Problem fit": 25, "Working product": 35, "Code quality": 25, Idea: 15 };
const SIX = { Benefit: 20, Product: 25, Safety: 20, Tests: 10, Docs: 10, Design: 15 };

async function draft(page: Page, id: string, marks: Record<string, number>) {
  await page.goto(`/h/${id}/rubric`);
  await page.getByRole("button", { name: "New version" }).first().click();
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  let n = 0;
  for (const [name, m] of Object.entries(marks)) await criterion(page, ++n, name, String(m));
}

test("C1 Two hackathons with different rubrics, 4 and 6 criteria", async () => {
  expected("Both rubrics are made on the screen and stored separately. The judges mark each project only with the criteria of its own hackathon.");
  const { page } = boss;
  const [a, b] = [await empty("C1 four"), await empty("C1 six")];
  for (const [id, marks] of [[a, FOUR], [b, SIX]] as const) {
    await draft(page, id, marks);
    await page.getByRole("button", { name: "Activate" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Activate" }).click();
    await expect(page.getByText("Active", { exact: true })).toBeVisible();
    const [r] = rubrics(id);
    expect(Object.fromEntries(stored(r!.id).map((c) => [c.name, c.m]))).toEqual(marks);
    expect(Object.fromEntries((await boss.json(`/hackathons/${id}/rubrics`))[0].criteria.map((c: { name: string; max_marks: number }) => [c.name, c.max_marks]))).toEqual(marks);
    await boss.json(`/hackathons/${id}/open`, "POST");
    const h = { id, name: "", base: `/hackathons/${id}`, rubric: r!.id };
    const { Team } = await evaluated(boss, h, { Team: project(id === a ? "four" : "six", "A=82 B=85") });
    const used = db<{ name: string }>(`SELECT DISTINCT c.name FROM criterion_scores s JOIN model_runs m ON m.id = s.run_id JOIN rubric_criteria c ON c.id = s.criterion_id WHERE m.submission_id = '${Team}'`).map((x) => x.name).sort();
    expect(used).toEqual(Object.keys(marks).sort());
  }
  await shot(page, "C1-six", true);
  actual("4 and 6 criteria stored and used. No criterion of one hackathon in the marks of the other.");
  proof("test_gate: two_hackathons_never_use_each_others_rubric");
});

test("C2 Add, edit, reorder and remove criteria, save a draft and return to it", async () => {
  expected("After leaving the page and coming back, the draft has exactly the last state, also in the database.");
  const { page } = boss;
  const id = await empty("C2");
  await draft(page, id, { First: 30, Second: 30, Third: 20 });
  await page.getByRole("button", { name: "Move Third up" }).click();
  await page.getByRole("button", { name: "Remove First" }).click();
  const top = page.getByRole("group", { name: "Criterion 1" });
  await top.getByLabel("Name", { exact: true }).fill("Third, renamed");
  await top.getByLabel("Marks", { exact: true }).fill("22.5");
  await top.getByLabel("Low marks when").fill("Changed guide");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("button", { name: "Save draft" })).toBeDisabled();
  await page.goto("/");
  await page.goto(`/h/${id}/rubric`);
  await expect(page.getByRole("group", { name: "Criterion 1" }).getByLabel("Name", { exact: true })).toHaveValue("Third, renamed");
  await expect(page.getByRole("group", { name: "Criterion 1" }).getByLabel("Low marks when")).toHaveValue("Changed guide");
  await expect(page.getByRole("group", { name: "Criterion 2" }).getByLabel("Name", { exact: true })).toHaveValue("Second");
  await expect(page.getByRole("group", { name: "Criterion 3" })).toHaveCount(0);
  expect(stored(rubrics(id)[0]!.id).map((c) => [c.name, c.m, c.low])).toEqual([["Third, renamed", 22.5, "Changed guide"], ["Second", 30, "Low level of second."]]);
  await shot(page, "C2-draft", true);
  // Leaving with unsaved changes asks first.
  await page.getByRole("group", { name: "Criterion 2" }).getByLabel("Name", { exact: true }).fill("Lost?");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Projects" }).click();
  await expect(page.getByRole("dialog", { name: "Leave without saving?" })).toBeVisible();
  await page.getByRole("button", { name: "Stay here" }).click();
  actual("Screen after returning and database are the same. Leaving with changes asks first.");
});

test("C3 Only a complete rubric with exactly 100 marks can be activated", async () => {
  expected("90, 99.5 and 105 refused on the screen and by the server, also an incomplete criterion. 100 works.");
  const { page } = boss;
  const id = await empty("C3");
  await draft(page, id, { One: 60, Two: 30 });
  const two = page.getByRole("group", { name: "Criterion 2" });
  const [r] = rubrics(id);
  const seen: string[] = [];
  for (const [marks, total] of [["30", "90"], ["39.5", "99.5"], ["45", "105"]] as const) {
    await two.getByLabel("Marks", { exact: true }).fill(marks);
    await expect(page.getByText(`The marks add up to ${total}. They must total 100.`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Activate" })).toBeDisabled();
    await boss.json(`/hackathons/${id}/rubrics/${r!.id}`, "PUT", { criteria: [{ name: "One", max_marks: 60, ...CRITERION }, { name: "Two", max_marks: Number(marks), ...CRITERION }] });
    const no = await boss.refused("POST", `/hackathons/${id}/rubrics/${r!.id}/activate`);
    expect(no.status).toBe(409);
    seen.push(`${total}: ${no.message}`);
  }
  await two.getByLabel("Marks", { exact: true }).fill("40");
  await two.getByLabel("High marks when").fill("");
  await expect(page.getByRole("button", { name: "Activate" })).toBeDisabled();
  await shot(page, "C3-incomplete", true);
  await boss.json(`/hackathons/${id}/rubrics/${r!.id}`, "PUT", { criteria: [{ name: "One", max_marks: 60, ...CRITERION }, { name: "Two", max_marks: 40, ...CRITERION, high: "" }] });
  expect((await boss.refused("POST", `/hackathons/${id}/rubrics/${r!.id}/activate`)).status).toBe(409);
  expect(rubrics(id)[0]!.status).toBe("DRAFT");
  await two.getByLabel("High marks when").fill("All of it");
  await page.getByRole("button", { name: "Activate" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Activate" }).click();
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
  expect(rubrics(id)[0]!.status).toBe("ACTIVE");
  actual(seen.join(" | "));
  proof("test_rubrics: total_must_be_exactly_100, empty_missing_or_repeated_parts_block_activation");
});

test("C4 A copied rubric is independent", async () => {
  expected("Changing the copy in the second hackathon leaves the original as it was, and the other way round.");
  const { page } = boss;
  const h = await hackathon(boss, "C4 source", FOUR);
  const id = await empty("C4 target");
  await page.goto(`/h/${id}/rubric`);
  await page.getByRole("button", { name: "New version" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Start from").selectOption({ label: h.name });
  await expect(dialog.getByLabel("Version to copy")).toBeVisible();
  await dialog.getByLabel("Version to copy").selectOption({ index: 1 });
  await dialog.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByRole("group", { name: "Criterion 4" })).toBeVisible();
  const copy = rubrics(id)[0]!.id;
  expect(stored(copy)).toEqual(stored(h.rubric));
  await page.getByRole("group", { name: "Criterion 1" }).getByLabel("Name", { exact: true }).fill("Changed in the copy");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("button", { name: "Save draft" })).toBeDisabled();
  expect(stored(copy)[0]!.name).toBe("Changed in the copy");
  expect(stored(h.rubric).map((c) => c.name)).toEqual(Object.keys(FOUR));
  await boss.json(`${h.base}/rubrics/${h.rubric}`, "PUT", { criteria: [{ name: "New original", max_marks: 100, ...CRITERION }] });
  expect(stored(copy)).toHaveLength(4);
  actual("Both sides stayed independent.");
});

test("C5 No evaluation without an active rubric", async () => {
  expected("The Start button is off, the reason is shown, the server refuses, and no request is made.");
  const { page } = boss;
  const h = await hackathon(boss, "C5");
  await boss.upload(h.id, "Ant", project("ant"));
  await idle(h);
  await boss.json(`${h.base}/close`, "POST");
  await idle(h);
  await boss.json(`${h.base}/rubrics/${h.rubric}/archive`, "POST");
  await page.goto(`/h/${h.id}/queue`);
  await expect(page.getByText("There is no active rubric.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start evaluation" })).toBeDisabled();
  await shot(page, "C5-no-rubric");
  const no = await boss.refused("POST", `${h.base}/evaluation`, { projects: 1 });
  expect(no.status).toBe(409);
  expect(one<{ n: number }>(`SELECT count(*) n FROM llm_usage WHERE hackathon_id = '${h.id}'`).n).toBe(0);
  actual(`Refused: ${no.message} 0 requests to a judge.`);
});

test("C6 Changing a used rubric makes a new version and evaluates everything again", async () => {
  expected("Number of projects, cost and a reason first. Then version 2, all old scores superseded and both projects marked again.");
  const { page } = boss;
  const h = await hackathon(boss, "C6");
  const ids = await evaluated(boss, h, { Ant: project("ant", "A=82 B=85"), Bee: project("bee", "A=70 B=71") });
  // The used version itself cannot be changed.
  expect((await boss.refused("PUT", `${h.base}/rubrics/${h.rubric}`, { criteria: [{ name: "X", max_marks: 100, ...CRITERION }] })).status).toBe(409);
  await draft(page, h.id, { Everything: 100 });
  await page.getByRole("button", { name: "Activate" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Activate" }).click();
  const dialog = page.getByRole("dialog", { name: "Evaluate all projects again?" });
  await expect(dialog).toContainText(/Projects\s*2/);
  await expect(dialog).toContainText(/\$\d/);
  const go = dialog.getByRole("button", { name: "Activate and evaluate 2 projects again" });
  await expect(go).toBeDisabled();
  await dialog.getByRole("textbox").fill(REASON);
  await shot(page, "C6-again");
  await go.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await idle(h);
  expect(rubrics(h.id).map((r) => [r.version, r.status])).toEqual([[1, "ARCHIVED"], [2, "ACTIVE"]]);
  const rows = db<{ v: number; old: boolean; n: number }>(`SELECT r.version v, x.superseded_at IS NOT NULL old, count(*) n FROM verifications x JOIN rubrics r ON r.id = x.rubric_id WHERE x.submission_id IN ('${ids.Ant}', '${ids.Bee}') GROUP BY 1, 2 ORDER BY 1`);
  expect(rows).toEqual([{ v: 1, old: true, n: 2 }, { v: 2, old: false, n: 2 }]);
  actual("Version 1 archived with 2 superseded scores, version 2 active with 2 new ones.");
  proof("test_judging: a_new_rubric_evaluates_everything_again");
});

test("C7 A used rubric is archived, not deleted, and versions are never mixed", async () => {
  expected("Deleting is refused. An old score that is made valid again by force does not appear on the leaderboard.");
  const h = await hackathon(boss, "C7");
  await evaluated(boss, h, { Ant: project("ant", "A=82 B=85"), Bee: project("bee", "A=70 B=71") });
  const no = await boss.refused("DELETE", `${h.base}/rubrics/${h.rubric}`);
  expect(no.status).toBe(409);
  const { id: second } = await boss.json(`${h.base}/rubrics`, "POST", {});
  await boss.json(`${h.base}/rubrics/${second}`, "PUT", { criteria: [{ name: "All", max_marks: 100, ...CRITERION }] });
  await boss.json(`${h.base}/rubrics/${second}/activate`, "POST", { projects: 2, reason: REASON });
  await idle(h);
  force(`SET session_replication_role = replica; UPDATE verifications v SET rubric_id = '${h.rubric}' FROM submissions s WHERE s.id = v.submission_id AND s.team_name = 'Ant' AND s.hackathon_id = '${h.id}' AND v.superseded_at IS NULL`);
  const { page } = boss;
  await page.goto(`/h/${h.id}/results?has=score&sort=rank`);
  await expect(page.getByText("1 project", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: /Bee/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Ant/ })).toHaveCount(0);
  await expect(page.getByText(/rubric version 2/)).toBeVisible();
  await shot(page, "C7-board");
  expect(rubrics(h.id)).toHaveLength(2);
  actual(`${no.message} The forced old score was left out.`);
  proof("test_results: the_leaderboard_has_one_hackathon_and_one_rubric_version");
});

test("C8 No rubric change after publishing, and never by a Reviewer or Viewer", async ({ browser }) => {
  expected("409 after publishing. 403 for a Reviewer and a Viewer for every way to change a rubric, and no buttons on their screen.");
  const h = await hackathon(boss, "C8");
  const people = [await person(browser, boss, "REVIEWER", "C8 R", [h.id]), await person(browser, boss, "VIEWER", "C8 V", [h.id])];
  const body = { criteria: [{ name: "X", max_marks: 100, ...CRITERION }] };
  const ways: [string, string, object?][] = [["POST", `${h.base}/rubrics`, {}], ["PUT", `${h.base}/rubrics/${h.rubric}`, body], ["POST", `${h.base}/rubrics/${h.rubric}/activate`], ["POST", `${h.base}/rubrics/${h.rubric}/archive`], ["DELETE", `${h.base}/rubrics/${h.rubric}`]];
  for (const who of people) {
    for (const [method, path, data] of ways) expect((await who.refused(method, path, data)).status, `${method} ${path}`).toBe(403);
    await who.page.goto(`/h/${h.id}/rubric`);
    await expect(who.page.getByText("Working product")).toBeVisible();
    await expect(who.page.getByRole("button", { name: /New version|Save|Archive|Activate|Add criterion/ })).toHaveCount(0);
  }
  await shot(people[1]!.page, "C8-viewer", true);
  force(`UPDATE hackathons SET status = 'PUBLISHED', published_at = now() WHERE id = '${h.id}'`);
  for (const [method, path, data] of ways) expect((await boss.refused(method, path, data)).status, `published ${method}`).toBe(409);
  await boss.page.goto(`/h/${h.id}/rubric`);
  await expect(boss.page.getByText("Working product")).toBeVisible();
  await expect(boss.page.getByRole("button", { name: /New version|Save|Archive|Activate|Add criterion/ })).toHaveCount(0);
  expect(stored(h.rubric)).toHaveLength(2);
  actual("10 tries refused with 403, 5 tries after publishing with 409. The rubric is unchanged.");
});
