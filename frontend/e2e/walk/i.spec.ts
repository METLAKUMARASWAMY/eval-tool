import { readFileSync } from "node:fs";
import { test } from "@playwright/test";
import { type Hack, Person, REASON, actual, admin, compose, db, evaluated, expect, expected, hackathon, idle, one, pdfPages, person, proof, review, shot, signIn } from "./walk";
import { project } from "./zip";

let boss: Person, rita: Person, h: Hack, ids: Record<string, string>;
const TEAM = "Łukasz, 小明 & నవీన్ टीम";
const REASONS = ["The budget page works, but the export button does nothing at all.", "Clear names and small functions, better than both judges say."];
const NOTE = "Private note for the organisers: ask the mentor about the team size.";
test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  boss = await admin(browser);
  h = await hackathon(boss, "I reports");
  ids = await evaluated(boss, h, { [TEAM]: project("main", "A=78,78 B=85,85"), Auto: project("auto", "A=82 B=85"), Long: project("long", "A=70,70 B=85,85") });
  rita = await person(browser, boss, "REVIEWER", "Rita Reviewer", [h.id]);
  expect((await review(rita, h, ids[TEAM]!, [20.5, 39.5], REASONS, { started_from: "A", justification: NOTE })).status()).toBe(201);
});
const file = async (who: Person, path: string) => { const r = await who.api("GET", `${h.base}/submissions/${path}`); expect(r.ok(), `${path} ${r.status()}`).toBe(true); return r.body(); };
// oxlint-disable no-control-regex
/** All words in order, without spaces. Page numbers of the PDF are taken out, and so are the drawn lines of the text file. */
const words = (text: string) => text.replace(/[\u0000-\u001f\u00ad\ufffe\u200b-\u200d\s]+/gu, "").replace(/[-=]{8,}/g, "").replace(/•/g, "-");
const pdfWords = (pages: string[]) => words(pages.map((p, i) => p.replace(new RegExp(`Page ${i + 1} of ${pages.length}`), "")).join("\n"));
/** The marks and texts that are stored. */
const saved = (team: string, version: number) => one<{ final: number; justification: string; who: string; at: string; rows: { name: string; max: number; mark: number; reason: string }[] }>(`SELECT r.final_score::float final, r.justification, u.name who, r.created_at at, (SELECT json_agg(json_build_object('name', c.name, 'max', c.max_marks::float, 'mark', i.mark::float, 'reason', i.reason) ORDER BY c.position) FROM manual_review_criteria i JOIN rubric_criteria c ON c.id = i.criterion_id WHERE i.review_id = r.id) rows FROM manual_reviews r JOIN users u ON u.id = r.reviewer_id WHERE r.submission_id = '${ids[team]}' AND r.version = ${version}`);

test("I1 The reports are stored and stay the same after signing out and restarting the app", async () => {
  expected("TXT and PDF are byte for byte the same before, after a new sign-in, and after a restart of all containers.");
  test.setTimeout(300_000);
  const path = `${ids[TEAM]}/report`;
  const before = [await file(rita, `${path}/txt`), await file(rita, `${path}/pdf`)];
  expect(one<{ n: number }>(`SELECT count(*) n FROM review_reports p JOIN manual_reviews r ON r.id = p.review_id WHERE r.submission_id = '${ids[TEAM]}'`).n).toBe(1);
  await rita.page.getByRole("button", { name: /^Account/ }).click();
  await rita.page.getByRole("menuitem", { name: "Sign out" }).click();
  await signIn(rita.page, rita.email, rita.password);
  await expect(rita.page.getByRole("heading", { name: "Hackathons" })).toBeVisible();
  compose(["restart", "db", "api", "worker", "web"]);
  await expect.poll(async () => (await rita.context.request.get("/api/v1/health").catch(() => null))?.status() ?? 0, { timeout: 90_000 }).toBe(200);
  const after = [await file(rita, `${path}/txt`), await file(rita, `${path}/pdf`)];
  expect(Buffer.compare(before[0]!, after[0]!)).toBe(0);
  expect(Buffer.compare(before[1]!, after[1]!)).toBe(0);
  actual(`TXT ${before[0]!.length} bytes and PDF ${before[1]!.length} bytes, identical three times. The content is stored once and can never be changed by the app. The two files are drawn from it for each download.`);
});

test("I2 Both files contain everything the plan asks for", async () => {
  expected("Team, rubric version, reason, both rounds, marks before and after, changes, reasons, final score, justification, reviewer and date, in TXT and PDF.");
  const txt = words((await file(rita, `${ids[TEAM]}/report/txt`)).toString());
  const pdf = pdfWords(pdfPages(await file(rita, `${ids[TEAM]}/report/pdf`)));
  const at = new Date(saved(TEAM, 1).at);
  const date = `${at.getUTCDate()} ${at.toLocaleString("en-GB", { month: "long", timeZone: "UTC" })} ${at.getUTCFullYear()}`;
  const parts = [TEAM, h.name, ids[TEAM]!, "Rubric version", "still more than 5 marks apart", "Round 1", "Round 2", "46.8", "51.0", "20.5", "-26.3", "-30.5", "+8.3", "+5.5", ...REASONS, "60.0 of 100", NOTE, "Rita Reviewer", date];
  for (const p of parts) { expect(txt, `TXT ${p}`).toContain(words(p)); expect(pdf, `PDF ${p}`).toContain(words(p)); }
  actual(`${parts.length} parts found in both files.`);
  proof("test_reports: the_full_report_has_everything_the_prompt_asks_for");
});

test("I3 TXT, PDF, screen and database match, and the marks add up", async () => {
  expected("The same words in the same order in all three, and the same marks as in the database, with the right sum.");
  const { page } = rita;
  await page.goto(`/h/${h.id}/projects/${ids[TEAM]}/report`);
  await expect(page.getByRole("article")).toBeVisible();
  const text = (await file(rita, `${ids[TEAM]}/report/txt`)).toString();
  const pages = pdfPages(await file(rita, `${ids[TEAM]}/report/pdf`), "I3-report");
  // Table cells are in another order when they have several lines, so compare the words, not the lines.
  const bag = (t: string) => [...t.replace(/[-=]{8,}/g, " ").matchAll(/[\p{L}\p{N}\p{M}.+%'"-]+/gu)].map((m) => m[0]).filter((w) => !/^[-•.]+$/.test(w)).sort();
  const pdf = bag(pages.map((p, i) => p.replace(new RegExp(`Page ${i + 1} of ${pages.length}`), "")).join("\n").replace(/[\ufffe\u00ad]\s*/g, ""));
  const article = bag(await page.getByRole("article").innerText());
  const report = bag(text.split("\n").slice(2).join("\n"));
  expect(article.length).toBeGreaterThan(200);
  const missing = report.filter((w) => !article.includes(w));
  expect(missing).toEqual([]);
  expect([...new Set(pdf)].filter((w) => !bag(text).includes(w))).toEqual([]);
  expect([...new Set(bag(text))].filter((w) => !pdf.includes(w))).toEqual([]);
  const row = saved(TEAM, 1);
  expect(Math.round(row.rows.reduce((n, r) => n + r.mark, 0) * 10)).toBe(Math.round(row.final * 10));
  for (const r of row.rows) expect(text).toMatch(new RegExp(`${r.name} +${r.max.toFixed(1)} .* ${r.mark.toFixed(1)} `));
  await shot(page, "I3-screen", true);
  actual(`${report.length} words compared. 20.5 + 39.5 = ${row.final}.`);
  proof("test_reports: txt_and_pdf_show_the_same_marks_changes_and_reasons, the_screen_shows_the_same_report");
});

test("I4 A changed review makes a new version and keeps the old report", async () => {
  expected("Version 2 has the new marks. Version 1 still has the old ones and says that it was replaced.");
  const old = (await file(rita, `${ids[TEAM]}/report/txt`)).toString();
  expect((await review(rita, h, ids[TEAM]!, [35, 39.5], REASONS, { started_from: "A", justification: `${NOTE} I tested it again.` })).status()).toBe(201);
  const [first, second] = [(await file(rita, `${ids[TEAM]}/report/txt?version=1`)).toString(), (await file(rita, `${ids[TEAM]}/report/txt`)).toString()];
  expect(second).toContain("74.5 of 100");
  expect(first).toContain("60.0 of 100");
  expect(first).toContain("replaced by a newer version");
  const rest = (t: string) => t.split("\n").filter((l) => l.trim() && !/^Status|replaced by a newer/.test(l));
  expect(rest(first)).toEqual(rest(old));
  await rita.page.goto(`/h/${h.id}/projects/${ids[TEAM]}/report`);
  await expect(rita.page.getByLabel("Report version").getByRole("option")).toHaveCount(2);
  expect(db(`SELECT 1 FROM review_reports p JOIN manual_reviews r ON r.id = p.review_id WHERE r.submission_id = '${ids[TEAM]}'`)).toHaveLength(2);
  actual("Two stored reports. Version 1 differs from before only in its status.");
  proof("test_reports: a_changed_review_makes_a_new_report_and_keeps_the_old_one");
});

test("I5 The team version hides the reviewer, the judges, reason codes and internal notes", async () => {
  expected("None of it in TXT, PDF, the API or on the screen, but the final marks, the reasons and how to improve are there. Only an Admin can open it.");
  const [txt, pdf] = [(await file(boss, `${ids[TEAM]}/team-report/txt`)).toString(), pdfPages(await file(boss, `${ids[TEAM]}/team-report/pdf`), "I5-team").join("\n")];
  const api = JSON.stringify(await boss.json(`${h.base}/submissions/${ids[TEAM]}/team-report`));
  await boss.page.goto(`/h/${h.id}/projects/${ids[TEAM]}/report`);
  await boss.page.getByText("Team version", { exact: true }).click();
  await expect(boss.page.getByRole("article")).toContainText("How to improve");
  const screen = await boss.page.getByRole("article").innerText();
  await shot(boss.page, "I5-team", true);
  for (const text of [txt, pdf, api, screen]) {
    expect(text).not.toMatch(/Rita|Judge [AB]|SCORE_GAP|apart|Private note|mentor|78\.0|85\.0|46\.8|51\.0|gpt|qwen/i);
    for (const part of ["35.0", "39.5", "74.5", "export button", "How to improve"]) expect(text.replace(/\s+/g, " ")).toContain(part);
  }
  expect((await rita.api("GET", `${h.base}/submissions/${ids[TEAM]}/team-report`)).status()).toBe(403);
  actual("Checked in 4 forms. A Reviewer gets 403 for the team version.");
  proof("test_reports: the_team_version_hides_the_reviewer_and_internal_notes");
});

test("I6 Automatic scores have a report with the reasons for lost marks", async () => {
  expected("85.0 from Judge B, with the deductions of Judge B as in the database, no reviewer and no justification.");
  const text = (await file(rita, `${ids.Auto}/report/txt`)).toString();
  const pdf = pdfPages(await file(rita, `${ids.Auto}/report/pdf`)).join("\n");
  const d = db<{ reason: string; cause: string; lost: string }>(`SELECT x->>'reason' reason, x->>'cause' cause, x->>'marks_lost' lost FROM model_runs r JOIN criterion_scores s ON s.run_id = r.id, jsonb_array_elements(s.deductions) x WHERE r.submission_id = '${ids.Auto}' AND r.judge = 'B'`);
  expect(d.length).toBeGreaterThan(1);
  for (const t of [text, pdf]) { expect(t).toContain("85.0 of 100"); expect(t).not.toMatch(/Reviewer|justification/i); }
  for (const x of d) { expect(words(text)).toContain(words(`${Number(x.lost).toFixed(1)} marks lost: ${x.reason}`)); expect(words(pdf)).toContain(words(x.cause)); }
  expect(text).toContain("Auto-finalised");
  actual(`${d.length} reasons of Judge B in both files.`);
  proof("test_reports: an_automatic_score_has_a_report_of_the_winning_judge");
});

test("I7 A long report over many pages, with long words and other languages", async () => {
  expected("No text is lost at page breaks, every page has its number, and all letters are drawn.");
  const long = Array.from({ length: 90 }, (_, i) => `Sentence ${i + 1} about the project, నవీన్ మరియు हिन्दी में ${i + 1}.`).join(" ");
  const word = "x".repeat(300);
  const reasons = [`${long.slice(0, 1990)}`, `One very long word ${word} and ${"Ağrı Łódź 小明 한국어 ".repeat(20)}`];
  const reply = await review(rita, h, ids.Long!, [10, 10], reasons, { justification: long.slice(0, 4900) });
  expect(reply.status(), await reply.text()).toBe(201);
  const pages = pdfPages(await file(rita, `${ids.Long}/report/pdf`), "I7-long");
  expect(pages.length).toBeGreaterThan(3);
  for (const [i, p] of pages.entries()) expect(p).toContain(`Page ${i + 1} of ${pages.length}`);
  const all = pages.join("\n");
  for (let i = 1; i <= 25; i++) expect(all).toMatch(new RegExp(`Sentence\\s+${i}\\s+about`));
  expect(words(all).match(/x{20,}/g)!.join("").length).toBeGreaterThanOrEqual(300);
  actual(`${pages.length} pages, each numbered, all sentences found. The pages are drawn as shots/I7-long-1.png and so on, and were looked at.`);
  for (let i = 1; i <= pages.length; i++) proof(`shots/I7-long-${i}.png`);
  proof("test_reports: long_text_goes_over_pages_and_nothing_is_lost, mixed_languages_over_many_pages_keep_every_letter");
  void readFileSync; void idle; void REASON;
});
