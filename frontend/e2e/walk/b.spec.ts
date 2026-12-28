import { readFileSync } from "node:fs";
import { type Page, test } from "@playwright/test";
import { type Hack, Person, REASON, actual, admin, close, db, evaluated, expect, expected, hackathon, idle, one, person, proof, sample, shot, statuses } from "./walk";
import { project, zip } from "./zip";

let boss: Person;
test.beforeAll(async ({ browser }) => { boss = await admin(browser); });
const FILES = process.env.WALK_FILES!;
const CONFIRM = { name: /I have read this text/ };
const saved = (id: string) => one<{ text: string; files: string[] }>(`SELECT p.text, (SELECT coalesce(json_agg(f.name ORDER BY l.position), '[]') FROM problem_version_files l JOIN problem_files f ON f.id = l.file_id WHERE l.version_id = p.id) files FROM problem_versions p WHERE p.hackathon_id = '${id}' AND is_current`);

async function form(page: Page, name: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "New hackathon" }).click();
  await page.getByLabel("Name").fill(name);
  return page.getByRole("dialog");
}
const box = async (page: Page) => { await page.getByText("Edit text", { exact: true }).click(); return page.getByRole("textbox", { name: "Problem statement" }); };
async function create(page: Page) {
  await page.getByRole("checkbox", CONFIRM).check();
  await page.getByRole("button", { name: "Create hackathon" }).click();
  await expect(page.getByText("No rubric yet")).toBeVisible();
  return new URL(page.url()).pathname.split("/")[2]!;
}

test("B1 A hackathon from typed text, from each file type, several files and a ZIP", async () => {
  expected("Eight hackathons. For each one the box, the API, the database and the page show the same text.");
  const { page } = boss;
  const md = { name: "task.md", mimeType: "text/markdown", buffer: Buffer.from("# Markdown task\n\n- One\n- Two\n") };
  const P = (n: string) => sample(`problem/${n}`);
  const ways: [string, string | string[] | typeof md | null, string][] = [
    ["typed", null, "Typed by hand."], ["PDF", P("statement.pdf"), "City Helper Challenge"], ["DOCX", P("rules.docx"), "Choose one city."], ["TXT", P("contact.txt"), "main hall"],
    ["MD", md, "Markdown task"], ["CSV", P("places.csv"), "120 rows and 9 columns"], ["several", [P("statement.pdf"), P("rules.docx"), P("contact.txt")], "Final ZIP"], ["ZIP", P("statement-with-starter.zip"), "Final ZIP"],
  ];
  const seen: string[] = [];
  for (const [way, files, words] of ways) {
    const dialog = await form(page, `B1 ${way} ${crypto.randomUUID().slice(0, 4)}`);
    if (files) { await dialog.locator("input[type=file]").setInputFiles(files as string); await expect(page.getByText(/^Text added from \d files?\. Please check it\.$/)).toBeVisible({ timeout: 60_000 }); }
    const field = files ? await box(page) : page.getByRole("textbox", { name: "Problem statement" });
    if (!files) await field.fill("Typed by hand.\n\n- नमस्ते & <b>bold</b>");
    const text = await field.inputValue();
    expect(text).toContain(words);
    const id = await create(page);
    expect((await boss.json(`/hackathons/${id}/problem`)).text).toBe(text);
    expect(saved(id).text).toBe(text);
    await page.goto(`/h/${id}/problem`);
    await expect(page.getByRole("region", { name: "Text of the problem statement" })).toContainText(words.replace("120 rows and 9 columns", "120 rows, 9 columns"));
    seen.push(`${way} (${saved(id).files.length} files)`);
  }
  await shot(page, "B1-zip", true);
  actual(`Same text everywhere for: ${seen.join(", ")}.`);
});

test("B2 The box fills itself and never overwrites edited text", async () => {
  expected("Filled after reading. After an edit, a change of the files changes nothing until the Admin answers.");
  const { page } = boss;
  const dialog = await form(page, "B2");
  await dialog.locator("input[type=file]").setInputFiles([sample("problem/contact.txt"), sample("problem/rules.docx")]);
  await expect(page.getByText("Text added from 2 files. Please check it.")).toBeVisible({ timeout: 60_000 });
  const field = await box(page);
  await field.fill(`${await field.inputValue()} MINE`);
  const mine = await field.inputValue();
  await page.getByRole("checkbox", { name: /contact.txt/ }).uncheck();
  await expect(page.getByText("The box already has your own text.")).toBeVisible();
  expect(await field.inputValue()).toBe(mine);
  await shot(page, "B2-asks");
  await page.getByRole("button", { name: "Keep my text" }).click();
  expect(await field.inputValue()).toBe(mine);
  actual("The question appeared, and the edited text stayed until an answer was given.");
  proof("problem.test.tsx: the box fills itself");
});

test("B3 Preview and Edit text match, and a CSV shows 0, 5 or 20 rows", async () => {
  expected("The table in the Preview has the same header, rows and column list as the text for the judges, for 5, 20 and 0 rows. The saved text is the last choice.");
  const { page } = boss;
  const dialog = await form(page, `B3 ${crypto.randomUUID().slice(0, 4)}`);
  await dialog.locator("input[type=file]").setInputFiles(sample("problem/places.csv"));
  await expect(page.getByText("Text added from 1 file. Please check it.")).toBeVisible({ timeout: 60_000 });
  const file = readFileSync(sample("problem/places.csv"), "utf8").trim().split("\n");
  for (const rows of ["5", "20", "0"]) {
    await page.getByRole("combobox", { name: /Rows for the judges/ }).selectOption(rows);
    await page.getByText("Preview", { exact: true }).click();
    const table = page.getByRole("group", { name: "Rows of places.csv" }).getByRole("row");
    await expect(table).toHaveCount(rows === "0" ? 0 : Number(rows) + 1);
    const text = await (await box(page)).inputValue();
    expect(text.split("\n").filter((l) => /^\| \d+ \| Place/.test(l))).toHaveLength(Number(rows));
    if (rows !== "0") for (const n of [1, Number(rows)]) expect(text).toContain(`| ${file[n]!.split(",").slice(0, 5).join(" | ")} |`);
    expect(text).toContain("| opened | date | 40 | 2011-02-15 |");
  }
  await page.getByRole("combobox", { name: /Rows for the judges/ }).selectOption("20");
  const text = await (await box(page)).inputValue();
  await page.getByText("Preview", { exact: true }).click();
  await shot(page, "B3-preview");
  const id = await create(page);
  expect(saved(id).text).toBe(text);
  // The number of empty values, counted here from the file itself.
  expect(file.slice(1).filter((l) => l.split(",")[5] === "").length).toBe(40);
  actual("0, 5 and 20 rows match in the Preview, the text and the database. 40 empty dates counted separately.");
});

test("B4 Bad files give a clear message and do not break the form", async () => {
  expected("Seven clear messages. A good file and saving still work in the same form.");
  const { page } = boss;
  const dialog = await form(page, `B4 ${crypto.randomUUID().slice(0, 4)}`);
  const buffer = (name: string, data: Buffer | string) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(data as Buffer) });
  const bad: [ReturnType<typeof buffer>, RegExp][] = [
    [buffer("scan.pdf", readFileSync(`${FILES}/scan.pdf`)), /no readable text.*Type or paste/], [buffer("damaged.pdf", readFileSync(`${FILES}/damaged.pdf`)), /damaged/],
    [buffer("photo.pdf", "\x89PNG not a pdf"), /not a PDF file, even if its name/], [buffer("big.txt", Buffer.alloc(21 * 1048576, "a")), /larger than 20 MB/],
    [buffer("unsafe.zip", zip({ "../../evil.txt": "x" })), /outside its own folder/], [buffer("bomb.zip", zip({ "a.txt": Buffer.alloc(30_000_000) })), /zip bomb/], [buffer("run.exe", "MZ"), /Use a PDF, DOCX/],
  ];
  const seen: string[] = [];
  for (const [file, message] of bad) {
    await dialog.locator("input[type=file]").setInputFiles(file);
    const row = dialog.getByRole("list", { name: "Files" }).getByRole("listitem").filter({ hasText: file.name });
    await expect(row.getByRole("alert")).toHaveText(message, { timeout: 60_000 });
    seen.push(`${file.name}: ${await row.getByRole("alert").innerText()}`);
  }
  await shot(page, "B4-bad-files");
  await dialog.locator("input[type=file]").setInputFiles(sample("problem/contact.txt"));
  await expect(page.getByText("Text added from 1 file. Please check it.")).toBeVisible({ timeout: 60_000 });
  const id = await create(page);
  expect(saved(id).files).toEqual(["contact.txt"]);
  actual(seen.join(" | "));
});

test("B5 An empty statement cannot be saved, and personal data gives a warning", async () => {
  expected("Refused on the screen and by the server, and nothing is stored. A warning names the email and the phone number.");
  const { page } = boss;
  const before = one<{ n: number }>("SELECT count(*) n FROM hackathons").n;
  await form(page, "B5");
  await page.getByRole("button", { name: "Create hackathon" }).click();
  await expect(page.getByText("Type the problem statement, or add a file.")).toBeVisible();
  for (const text of ["", "  \n\t "]) expect((await boss.refused("POST", "/hackathons", { name: "B5", problem_statement: text, confirmed: true })).status).toBe(422);
  expect(one<{ n: number }>("SELECT count(*) n FROM hackathons").n).toBe(before);
  await page.getByRole("textbox", { name: "Problem statement" }).fill("Write to help@example.com or call +91 98765 43210.");
  await expect(page.getByText("This text seems to contain 1 email address and 1 phone number.")).toBeVisible();
  await shot(page, "B5-warning");
  actual("Three tries refused, no row stored. The warning appeared.");
});

test("B6 Original files are only for members of that hackathon", async ({ browser }) => {
  expected("Viewer, Reviewer and Admin of the hackathon can preview and download the exact file. Others get 404, people without a sign-in 401.");
  const { page } = boss;
  const dialog = await form(page, `B6 ${crypto.randomUUID().slice(0, 4)}`);
  await dialog.locator("input[type=file]").setInputFiles(sample("problem/statement.pdf"));
  await expect(page.getByText("Text added from 1 file. Please check it.")).toBeVisible({ timeout: 60_000 });
  const id = await create(page);
  const [viewer, reviewer, outsider] = [await person(browser, boss, "VIEWER", "In V", [id]), await person(browser, boss, "REVIEWER", "In R", [id]), await person(browser, boss, "REVIEWER", "Out R")];
  const file = (await boss.json(`/hackathons/${id}/problem`)).files[0].id;
  const path = `/hackathons/${id}/problem/files/${file}`;
  const real = readFileSync(sample("problem/statement.pdf"));
  for (const who of [viewer, reviewer, boss]) {
    expect((await who.json(path)).text).toContain("City Helper Challenge");
    expect(Buffer.compare(await (await who.api("GET", `${path}/download`)).body(), real)).toBe(0);
  }
  await viewer.page.goto(`/h/${id}/problem`);
  const [got] = await Promise.all([viewer.page.waitForEvent("download"), viewer.page.getByRole("button", { name: "Download statement.pdf" }).click()]);
  expect(Buffer.compare(readFileSync(await got.path()), real)).toBe(0);
  for (const p of [path, `${path}/download`, `/hackathons/${id}/problem`]) expect((await outsider.api("GET", p)).status()).toBe(404);
  const nobody = await browser.newContext();
  expect((await nobody.request.get(`/api/v1${path}/download`)).status()).toBe(401);
  await outsider.page.goto(`/h/${id}/problem`);
  await expect(outsider.page.getByText("It does not exist, or you do not have access to it.")).toBeVisible();
  await shot(outsider.page, "B6-outsider");
  actual("Three members got the identical file. The outsider got 404 three times, no sign-in 401.");
});

test("B7 A change after the start asks for a reason and evaluates all clean projects again", async () => {
  expected("Version 2 with the reason. Both clean projects are marked again from round 1 with the new text. The held pair is not touched. Old results are kept as superseded.");
  const { page } = boss;
  const h: Hack = await hackathon(boss, "B7");
  await evaluated(boss, h, { Ant: project("ant", "A=82 B=85"), Bee: project("bee", "A=78,80 B=85,83"), One: project("same"), Two: project("same") });
  expect(statuses(h)).toEqual({ Ant: "AUTO_FINALISED", Bee: "AUTO_FINALISED", One: "ON_HOLD", Two: "ON_HOLD" });
  await page.goto(`/h/${h.id}/setup`);
  const panel = page.getByRole("region", { name: "Problem statement" });
  await panel.getByText("Edit text", { exact: true }).click();
  await panel.getByRole("textbox", { name: "Problem statement" }).fill("Build something for the whole region.");
  await panel.getByRole("checkbox", CONFIRM).check();
  await expect(panel.getByText(/it becomes version 2, and 2 projects are evaluated again/)).toBeVisible();
  await panel.getByRole("button", { name: "Save problem statement" }).click();
  const dialog = page.getByRole("dialog");
  const go = dialog.getByRole("button", { name: "Save and evaluate 2 projects again" });
  await expect(go).toBeDisabled();
  await dialog.getByRole("textbox").fill(REASON);
  await shot(page, "B7-again");
  await go.click();
  await expect(dialog).toHaveCount(0);
  await idle(h);
  const versions = db<{ version: number; reason: string | null; text: string }>(`SELECT version, reason, text FROM problem_versions WHERE hackathon_id = '${h.id}' ORDER BY version`);
  expect(versions.map((v) => [v.version, v.reason])).toEqual([[1, null], [2, REASON]]);
  const runs = db<{ team: string; round: number; v: number; old: boolean }>(`SELECT s.team_name team, r.round, p.version v, r.superseded_at IS NOT NULL old FROM model_runs r JOIN submissions s ON s.id = r.submission_id JOIN problem_versions p ON p.id = r.problem_id WHERE s.hackathon_id = '${h.id}' AND r.judge = 'A' ORDER BY 1, 3, 2`);
  expect(runs.map((r) => `${r.team} r${r.round} v${r.v} ${r.old ? "old" : "counts"}`)).toEqual(["Ant r1 v1 old", "Ant r1 v2 counts", "Bee r1 v1 old", "Bee r2 v1 old", "Bee r1 v2 counts", "Bee r2 v2 counts"]);
  expect(statuses(h)).toEqual({ Ant: "AUTO_FINALISED", Bee: "AUTO_FINALISED", One: "ON_HOLD", Two: "ON_HOLD" });
  expect(one<{ reason: string }>(`SELECT reason FROM audit_log WHERE action = 'PROBLEM_CHANGED' AND hackathon_id = '${h.id}'`).reason).toBe(REASON);
  actual("2 versions, 6 runs of Judge A as expected, held pair untouched, reason in the audit log.");
  proof("test_problem: a_change_after_the_start_evaluates_every_clean_project_again, an_answer_to_the_old_text_is_never_saved");
  void close;
});
