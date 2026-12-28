import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "@playwright/test";
import { checks } from "./fg";
import { type Hack, Person, actual, admin, db, evaluated, expect, expected, force, hackathon, idle, inside, one, person, proof, sample, send, shot } from "./walk";
import { project } from "./zip";

let boss: Person, many: Hack;
const seeder = readFileSync(new URL("../../../tools/seed/many.py", import.meta.url), "utf8");
test.beforeAll(async ({ browser }) => {
  boss = await admin(browser);
  let id = one<{ id: string } | undefined>("SELECT id FROM hackathons WHERE name = 'Two Hundred Teams'")?.id;
  id ??= inside("api", ["python", "-"], seeder).trim();
  many = { id, name: "Two Hundred Teams", base: `/hackathons/${id}`, rubric: "" };
});
/** What the tables say, with own SQL. */
interface Row { team: string; status: string; failed: boolean; a: number | null; b: number | null; gap: number | null; final: number | null }
const truth = (h: Hack) => db<Row>(`SELECT s.team_name team, s.status, EXISTS (SELECT 1 FROM jobs j WHERE j.submission_id = s.id AND j.state = 'FAILED') failed, v.total_a::float a, v.total_b::float b, v.gap::float gap, coalesce(m.final_score, v.final_score)::float final FROM submissions s LEFT JOIN LATERAL (SELECT * FROM verifications WHERE submission_id = s.id AND superseded_at IS NULL ORDER BY round DESC LIMIT 1) v ON true LEFT JOIN manual_reviews m ON m.submission_id = s.id AND m.superseded_at IS NULL WHERE s.hackathon_id = '${h.id}' AND s.is_kept IS NOT false`);
const count = (list: string[]) => Object.fromEntries([...new Set(list)].map((x) => [x, list.filter((y) => y === x).length]));

test("J1 Every number and chart matches the database and the list it opens", async () => {
  expected("All status numbers, chart groups and totals are the same in the database, the API, on the screen and in the list behind each link.");
  test.setTimeout(400_000);
  const rows = truth(many), d = await boss.json(`${many.base}/dashboard`);
  expect(Object.fromEntries(d.statuses.map((s: { status: string; count: number }) => [s.status, s.count]))).toEqual(count(rows.map((r) => (r.failed ? "FAILED" : r.status))));
  expect([...d.scores].sort()).toEqual(rows.flatMap((r) => (r.final === null ? [] : [r.final])).sort());
  expect(d.points.map((p: { team_name: string; judge_a: number; judge_b: number; gap: number }) => [p.team_name, p.judge_a, p.judge_b, p.gap].join()).sort()).toEqual(rows.filter((r) => r.gap !== null).map((r) => [r.team, r.a, r.b, r.gap].join()).sort());
  const { page } = boss;
  await page.goto(`/h/${many.id}/dashboard`);
  await expect(page.getByRole("region", { name: "Progress" })).toBeVisible();
  await shot(page, "J1-dashboard", true);
  const links: [string, number][] = [];
  for (const area of ["Progress", "Needs attention"]) for (const l of await page.getByRole("region", { name: area }).getByRole("link").all()) links.push([(await l.getAttribute("href"))!, Number((await l.innerText()).match(/\d+/)![0])]);
  for (const title of ["Final scores", "Gap between judges"]) {
    await page.getByRole("button", { name: `Show table: ${title}` }).click();
    for (const row of await page.getByRole("region", { name: `${title} table` }).getByRole("row").all()) if (await row.getByRole("link").count()) links.push([(await row.getByRole("link").getAttribute("href"))!, Number(await row.getByRole("cell").last().innerText())]);
  }
  for (const l of await page.getByRole("link", { name: /^Open .*\d+ projects/ }).all()) links.push([(await l.getAttribute("href"))!, Number((await l.innerText()).match(/\d+/)![0])]);
  for (const [href, n] of links) { await page.goto(href); await expect(page.getByRole("status").filter({ hasText: /^\d+ projects?$/ }), href).toHaveText(`${n} project${n === 1 ? "" : "s"}`); }
  actual(`${links.length} numbers clicked, each list has the same count. ${rows.length} teams, ${d.scores.length} scores, ${d.points.length} points equal the database.`);
  proof("test_results: every_number_on_the_dashboard_is_in_the_database_and_opens_the_same_list, the_criterion_averages_are_calculated_from_the_saved_marks");
});

test("J2 One hackathon, one rubric version, shared ranks, without held and disqualified teams", async () => {
  expected("Ranks 1, 1, 3, 4 for 85, 85, 80, 71. The held and the disqualified team have no rank. Another hackathon does not change it.");
  const h = await hackathon(boss, "J2"), other = await hackathon(boss, "J2 other");
  await evaluated(boss, other, { Star: project("star", "A=99 B=99") });
  await send(boss, h, { A: project("aaaa", "A=82 B=85"), B: project("bbbb", "A=85 B=84"), C: project("cccc", "A=80 B=80"), D: project("dddd", "A=70 B=71"), Held1: project("held"), Held2: project("held"), Out1: project("outt", "A=100 B=100"), Out2: project("outt", "A=100 B=100") });
  await idle(h);
  await boss.json(`${h.base}/close`, "POST");
  await idle(h);
  const m = (await boss.json(`${h.base}/plagiarism`)).matches.find((x: { a: { team_name: string } }) => x.a.team_name.startsWith("Out"));
  for (const s of [m.a, m.b]) await boss.json(`${h.base}/submissions/${s.id}/decision`, "POST", { decision: "DISQUALIFY", reason: "Both teams handed in the same files and said so.", match_ids: s.open_match_ids });
  await boss.json(`${h.base}/evaluation`, "POST", { projects: 4 });
  await idle(h);
  const { page } = boss;
  await page.goto(`/h/${h.id}/results?has=score&sort=rank`);
  await expect(page.getByText("4 projects", { exact: true })).toBeVisible();
  const cells = await page.getByRole("row").evaluateAll((rows) => rows.slice(1).map((r) => [...r.querySelectorAll("td")].slice(0, 4).map((c) => (c as HTMLElement).innerText.trim())));
  expect(cells.map((c) => [c[0], c[1], c[3]])).toEqual([["1", "A", "85.0"], ["1", "B", "85.0"], ["3", "C", "80.0"], ["4", "D", "71.0"]]);
  await shot(page, "J2-board");
  const all = Object.fromEntries((await boss.json(`${h.base}/results`)).items.map((r: { team_name: string; rank: number | null }) => [r.team_name, r.rank]));
  expect(all).toEqual({ A: 1, B: 1, C: 3, D: 4, Held1: null, Held2: null, Out1: null, Out2: null });
  actual("Ranks as expected. 99.0 of the other hackathon is not there.");
  proof("test_results: the_leaderboard_has_one_hackathon_and_one_rubric_version");
});

test("J3 Scores say Provisional until they are published", async () => {
  expected('"Provisional" on the dashboard, the results and in the CSV before publishing, "Published" and "Final" after it.');
  const h = await hackathon(boss, "J3");
  await evaluated(boss, h, { Ant: project("antt", "A=82 B=85") });
  const { page } = boss;
  const look = async () => {
    await page.goto(`/h/${h.id}/results`);
    await expect(page.getByRole("row", { name: /Ant/ })).toBeVisible();
    const badge = (await page.getByText("Provisional", { exact: true }).count()) ? "Provisional" : (await page.getByText("Published", { exact: true }).count()) ? "Published" : "none";
    await page.goto(`/h/${h.id}/dashboard`);
    await expect(page.getByRole("region", { name: "Progress" })).toBeVisible();
    const dash = (await page.getByText("Scores are provisional").count()) ? "provisional" : "published";
    return [badge, dash, (await (await boss.api("GET", `${h.base}/results/csv`)).text()).split("\r\n")[1]!.split(",")[4]];
  };
  const before = await look();
  force(`UPDATE submissions SET status = 'PUBLISHED' WHERE hackathon_id = '${h.id}'; UPDATE hackathons SET status = 'PUBLISHED', published_at = now() WHERE id = '${h.id}'`);
  const after = await look();
  expect([before, after]).toEqual([["Provisional", "provisional", "Provisional"], ["Published", "published", "Final"]]);
  actual(`Before: ${before.join(", ")}. After: ${after.join(", ")}.`);
});

test("J4 Sorting, filters, search and pages with 200 projects, and speed", async () => {
  expected("Every order and filter gives the same as the database. Each step on the screen takes less than 1 second.");
  const { page } = boss;
  const rows = truth(many);
  const get = async (q: string) => { const items: Record<string, unknown>[] = []; for (let p = 1; ; p++) { const r = await boss.json(`${many.base}/results?${q}&page=${p}&page_size=100`); items.push(...r.items); if (items.length >= r.total) return items; } };
  for (const [sort, field] of [["score", "final"], ["judge_a", "a"], ["judge_b", "b"], ["gap", "gap"]] as const) for (const down of [false, true]) {
    const real = rows.flatMap((r) => (r[field] === null ? [] : [r[field] as number])).sort((x, y) => (down ? y - x : x - y));
    expect((await get(`sort=${sort}&descending=${down}`)).map((r) => r[sort]).filter((v) => v !== null)).toEqual(real);
  }
  expect(await get("status=NEEDS_REVIEW")).toHaveLength(rows.filter((r) => r.status === "NEEDS_REVIEW").length);
  expect((await get("search=orbit")).map((r) => r.team_name).sort()).toEqual(rows.map((r) => r.team).filter((t) => /orbit/i.test(t)).sort());
  await page.goto(`/h/${many.id}/results?size=100`);
  await expect(page.getByRole("row")).toHaveCount(101);
  const times: Record<string, number> = {};
  const time = async (name: string, act: () => Promise<unknown>, done: () => Promise<unknown>) => { const t = Date.now(); await act(); await done(); times[name] = Date.now() - t; };
  const top = Math.max(...rows.map((r) => r.final ?? 0)).toFixed(1);
  await time("sort", () => page.getByRole("button", { name: "Final score" }).click(), () => expect(page.getByRole("row").nth(1)).toContainText(top));
  await time("next page", () => page.getByRole("button", { name: "Next" }).click(), () => expect(page.getByText("Page 2 of 2")).toBeVisible());
  await time("filter", () => page.getByLabel("Status").selectOption({ label: "Needs review" }), () => expect(page.getByText("14 projects", { exact: true })).toBeVisible());
  await shot(page, "J4-filter");
  await page.goto(`/h/${many.id}/results`);
  await time("search", async () => { await page.getByLabel("Team", { exact: true }).fill("orbit"); await page.getByRole("button", { name: "Search", exact: true }).click(); }, () => expect(page.getByText(/^\d+ projects$/).first()).not.toHaveText("200 projects"));
  for (const [name, ms] of Object.entries(times)) expect(ms, name).toBeLessThan(1000);
  actual(`8 orders, 2 filters equal the database. ${Object.entries(times).map(([n, t]) => `${n} ${t} ms`).join(", ")}.`);
  proof("test_results: results_stay_fast_with_200_teams");
});

/** Opens a file in a real spreadsheet program on this Mac, reads the first cells, and closes it without saving. */
function spreadsheet(program: "Numbers" | "Microsoft Excel", file: string, columns: number, rows: number): string[][] {
  const script = program === "Numbers"
    ? `tell application "Numbers"\nset d to open POSIX file "${file}"\ndelay 2\nset out to ""\ntell table 1 of sheet 1 of d\nrepeat with r from 1 to ${rows}\nrepeat with c from 1 to ${columns}\nset x to cell c of row r\nset v to value of x\nif v is missing value then set v to ""\nset f to formula of x\nif f is not missing value then set v to "FORMULA:" & f\nset out to out & v & tab\nend repeat\nset out to out & linefeed\nend repeat\nend tell\nclose d saving no\nreturn out\nend tell`
    : `set sep to character id 9\ntell application "Microsoft Excel"\nrepeat 60 times\nif (count of workbooks) > 0 then exit repeat\ndelay 0.5\nend repeat\ndelay 1\nset out to ""\nrepeat with r from 1 to ${rows}\nrepeat with c from 1 to ${columns}\nset x to cell r of column c of active sheet\nset f to formula of x\nif f starts with "=" then\nset v to "FORMULA:" & f\nelse\nset v to string value of x\nend if\nset out to out & v & sep\nend repeat\nset out to out & linefeed\nend repeat\nclose active workbook saving no\nreturn out\nend tell`;
  // Is it already open? Then it stays open afterwards.
  const running = () => { try { execFileSync("pgrep", ["-x", program]); return true; } catch { return false; } };
  const before = running();
  // Numbers has to run before a script can talk to it. Excel gets the file like with a double click, so it may read it.
  execFileSync("open", ["-g", "-a", program, ...(program === "Numbers" ? [] : [file])]);
  for (let i = 0; i < 40 && !running(); i++) execFileSync("sleep", ["0.5"]);
  const text = execFileSync("perl", ["-e", "alarm 90; exec @ARGV", "osascript", "-e", script], { encoding: "utf8" });
  if (!before) execFileSync("osascript", ["-e", `tell application "${program}" to quit saving no`]);
  return text.split("\n").slice(0, rows).map((l) => l.split("\t").slice(0, columns));
}
for (const [letter, program] of [["a", "Numbers"], ["b", "Microsoft Excel"]] as const) {
  test(`J5${letter} The CSV opens correctly in ${program}, matches the screen and runs no formula`, async () => {
    expected("201 rows. The first rows have the same teams, scores and ranks as the page. No cell is a formula, also for teams named =HYPERLINK, +, - and @.");
    const reply = await boss.api("GET", `${many.base}/results/csv`);
    const file = `${mkdtempSync(`${tmpdir()}/walk-csv-`)}/results.csv`;
    writeFileSync(file, await reply.body());
    const cells = spreadsheet(program, file, 6, 60);
    expect(cells[0]!.map((c) => c.replace("\ufeff", ""))).toEqual(["Rank", "Team", "Status", "Final score", "Score is", "Rubric version"]);
    const items = (await boss.json(`${many.base}/results?page_size=100`)).items as { team_name: string; score: number | null; rank: number | null }[];
    for (const [i, row] of cells.slice(1).entries()) {
      expect(row.join(), `row ${i}`).not.toContain("FORMULA:");
      expect(row[1]!.replace(/^'/, "")).toBe(items[i]!.team_name);
      expect(row[3] ? Number(row[3]) : null).toBe(items[i]!.score);
      expect(row[0] ? Number(row[0]) : null).toBe(items[i]!.rank);
    }
    const special = cells.filter((c) => /^'?[=+\-@]/.test(c[1]!)).map((c) => c[1]);
    expect(special).toHaveLength(4);
    actual(`59 rows equal the page. Shown as text: ${special.join(" | ")}. Names in other languages are right.`);
    proof("test_results: a_team_name_can_never_run_as_a_formula, the_csv_file_has_the_same_rows_and_numbers_as_the_page");
  });
}

test("J6 Usage shows the right tokens and cost", async () => {
  expected("The totals, each judge and each hackathon are the sums of the single requests, and each cost is tokens times price.");
  const u = await boss.json("/usage");
  const all = one<{ calls: number; tokens: number; cost: number }>("SELECT count(*) calls, sum(input_tokens + output_tokens) tokens, sum(cost_usd)::float cost FROM llm_usage");
  expect([u.calls, u.tokens]).toEqual([all.calls, all.tokens]);
  expect(Math.abs(u.cost - all.cost)).toBeLessThan(1e-6);
  for (const j of u.judges) { const r = one<{ calls: number; cost: number }>(`SELECT count(*) calls, sum(cost_usd)::float cost FROM llm_usage WHERE judge = '${j.judge}' AND model = '${j.model}' AND mode = '${j.mode}'`); expect(j.calls).toBe(r.calls); expect(Math.abs(j.cost - r.cost)).toBeLessThan(1e-6); }
  const PRICE = { A: [0.09, 0.36], B: [0.14, 0.8] } as const;
  const single = db<{ judge: "A" | "B"; i: number; o: number; cost: number }>("SELECT judge, input_tokens i, output_tokens o, cost_usd::float cost FROM llm_usage WHERE model IN ('openai/gpt-oss-120b', 'qwen/qwen3-235b-a22b-2507') AND hackathon_id NOT IN (SELECT id FROM hackathons WHERE name = 'Two Hundred Teams') AND result = 'OK' LIMIT 2000");
  for (const s of single) expect(Math.abs((s.i * PRICE[s.judge][0] + s.o * PRICE[s.judge][1]) / 1e6 - s.cost)).toBeLessThan(1.1e-6);
  await boss.page.goto("/usage");
  await expect(boss.page.getByText(all.calls.toLocaleString("en"), { exact: true }).first()).toBeVisible();
  await expect(boss.page.getByText("Nothing was paid", { exact: false })).toBeVisible();
  await shot(boss.page, "J6-usage", true);
  actual(`${all.calls} requests, ${all.tokens} tokens, $${all.cost.toFixed(4)}. ${single.length} single costs calculated again.`);
});

test("J7 Calibration numbers are right against values worked out separately", async () => {
  expected("Average error, share within 5, Spearman and signed error equal my own calculation from the raw rows. The label says that it is not real accuracy.");
  test.setTimeout(300_000);
  const { page } = boss;
  const { id } = await boss.json("/hackathons", "POST", { name: `J7 ${crypto.randomUUID().slice(0, 4)}`, problem_statement: "Old projects.", is_calibration: true, confirmed: true });
  const h: Hack = { id, name: "", base: `/hackathons/${id}`, rubric: "" };
  const { id: rubric } = await boss.json(`${h.base}/rubrics`, "POST", {});
  const level = { description: "x", low: "x", medium: "x", high: "x" };
  await boss.json(`${h.base}/rubrics/${rubric}`, "PUT", { criteria: [{ name: "Product", max_marks: 60, ...level }, { name: "Quality", max_marks: 40, ...level }] });
  await boss.json(`${h.base}/rubrics/${rubric}/activate`, "POST");
  await boss.json(`${h.base}/open`, "POST");
  const names = ["express-budget", "express-carpool", "express-plants", "express-quiz", "express-tickets", "flask-clinic", "flask-habits", "flask-library", "flask-parking", "flask-polls"];
  const human = [71.5, 71.5, 58, 77, 91, 50.5, 72, 65, 74, 68];
  const ids = await send(boss, h, Object.fromEntries(names.map((n) => [n, sample(`calibration/past-${n}.zip`)])));
  await idle(h);
  await boss.json(`${h.base}/close`, "POST");
  await idle(h);
  await boss.json(`${h.base}/calibration/scores`, "PUT", { scores: names.map((n, i) => ({ submission_id: ids[n], human_score: human[i] })) });
  await boss.json(`${h.base}/calibration`, "POST", { projects: 10 });
  await idle(h, 240_000);
  await expect.poll(async () => (await boss.json(`${h.base}/calibration`)).run.state, { timeout: 60_000 }).toBe("DONE");
  const raw = db<{ s: string; human: number; a: number; b: number; final: number }>(`SELECT r.submission_id s, r.human_score::float human, r.total_a::float a, r.total_b::float b, r.final_score::float final FROM calibration_results r JOIN calibration_runs c ON c.id = r.run_id WHERE c.hackathon_id = '${id}'`);
  expect(raw).toHaveLength(30);
  const mean = (x: number[]) => x.reduce((p, q) => p + q, 0) / x.length;
  // Spearman as the Pearson correlation of ranks, with middle ranks for equal values.
  const ranks = (x: number[]) => x.map((v) => 1 + x.filter((w) => w < v).length + (x.filter((w) => w === v).length - 1) / 2);
  const pearson = (x: number[], y: number[]) => { const [mx, my] = [mean(x), mean(y)]; const s = (p: number[], q: number[], a: number, b: number) => p.reduce((n, v, i) => n + (v - a) * (q[i]! - b), 0); return s(x, y, mx, my) / Math.sqrt(s(x, x, mx, mx) * s(y, y, my, my)); };
  const { report, run } = await boss.json(`${h.base}/calibration`);
  const seen: string[] = [];
  for (const [part, field] of [["app", "final"], ["judge_a", "a"], ["judge_b", "b"]] as const) {
    const e = raw.map((r) => r[field] - r.human);
    const each = [...new Set(raw.map((r) => r.s))].map((s) => raw.filter((r) => r.s === s));
    const mine = [mean(e.map(Math.abs)), (100 * e.filter((x) => Math.abs(x) <= 5).length) / e.length, mean(e), pearson(ranks(each.map((x) => x[0]!.human)), ranks(each.map((x) => mean(x.map((r) => r[field])))))];
    const app = [report[part].mean_error, report[part].within_5, report[part].signed_error, report[part].spearman];
    for (const i of [0, 1, 2, 3]) expect(Math.abs(mine[i]! - app[i]), `${part} ${i}`).toBeLessThan(1e-6);
    seen.push(`${part}: ${mine.map((x) => x.toFixed(3)).join(", ")}`);
  }
  expect(run.label).toBe("Test mode, not real accuracy");
  await page.goto(`/h/${id}/calibration`);
  await expect(page.getByText("Test mode, not real accuracy").first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Accuracy numbers" })).toContainText(report.app.mean_error.toFixed(2));
  await shot(page, "J7-calibration", true);
  actual(seen.join(" | "));
  proof("test_calibration: spearman, the_error_numbers_with_an_example_by_hand");
  void checks; void person;
});
