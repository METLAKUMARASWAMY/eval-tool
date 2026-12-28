import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";
import { type Hack, Person, actual, admin, close, db, evaluated, expect, expected, force, hackathon, idle, one, proof, requests, sample, send, shot, start, statuses } from "./walk";
import { project, zip } from "./zip";

let boss: Person;
test.beforeAll(async ({ browser }) => { boss = await admin(browser); });
const REASON = "They showed us the history of their own work from the event.";
const small = (name: string) => readFileSync(fileURLToPath(new URL(`../../../tools/similarity/projects/${name}`, import.meta.url)), "utf8");
interface Side { id: string; team_name: string; open_match_ids: string[] }
const matches = async (h: Hack) => (await boss.json(`${h.base}/plagiarism`)).matches as { id: string; reason: string; similarity: number; a: Side; b: Side }[];
const pairs = async (h: Hack) => (await matches(h)).map((m) => `${[m.a.team_name, m.b.team_name].sort().join("+")} ${m.reason}`).sort();
async function decide(h: Hack, team: string, decision: "CLEAR" | "DISQUALIFY", reason = REASON) {
  const side = (await matches(h)).flatMap((m) => [m.a, m.b]).find((s) => s.team_name === team)!;
  return boss.api("POST", `${h.base}/submissions/${side.id}/decision`, { decision, reason, match_ids: side.open_match_ids });
}
/** Unpacks a normal ZIP and packs it again in another order, with another folder and other compression. */
function again(data: Buffer): Buffer {
  const files: [string, Buffer][] = [];
  for (let at = 0; data.readUInt32LE(at) === 0x04034b50;) {
    const [method, packedSize, n, x] = [data.readUInt16LE(at + 8), data.readUInt32LE(at + 18), data.readUInt16LE(at + 26), data.readUInt16LE(at + 28)];
    const from = at + 30 + n + x, body = data.subarray(from, from + packedSize);
    files.push([data.subarray(at + 30, at + 30 + n).toString(), method ? inflateRawSync(body) : body]);
    at = from + packedSize;
  }
  return zip(files.reverse().map(([name, d]) => ({ name: `other-folder/${name}`, data: d, stored: true })));
}

test("E1 Nothing is evaluated before submissions are closed and every project is checked", async () => {
  expected("Start is refused while open and until every project is checked. 0 requests before that.");
  const { page } = boss;
  const h = await hackathon(boss, "E1");
  await send(boss, h, { Ant: project("ant"), Bee: project("bee") });
  await idle(h);
  await page.goto(`/h/${h.id}/queue`);
  await expect(page.getByText("Submissions are not closed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start evaluation" })).toBeDisabled();
  await shot(page, "E1-open");
  const open = await boss.refused("POST", `${h.base}/evaluation`, { projects: 2 });
  await boss.json("/queue/pause", "POST"); // The check waits, so this state can be looked at.
  await boss.json(`${h.base}/close`, "POST");
  const unchecked = await boss.refused("POST", `${h.base}/evaluation`, { projects: 2 });
  await boss.json("/queue/resume", "POST");
  expect([open.status, unchecked.status]).toEqual([409, 409]);
  expect(requests(h)).toBe(0);
  await idle(h);
  await start(boss, h);
  await idle(h);
  expect(requests(h)).toBeGreaterThanOrEqual(4);
  actual(`${open.message} | ${unchecked.message} | then it works`);
  proof("test_gate: nothing_is_evaluated_before_closing_and_checking_everything");
});

test("E2 An exact copy, a re-zipped copy and a copy with new names go on hold with their originals", async () => {
  expected("All 6 projects of the three pairs on hold, DUPLICATE twice and PLAGIARISM once. An unrelated project goes on.");
  const h = await hackathon(boss, "E2");
  const river = readFileSync(sample("team-river.zip")), maple = readFileSync(sample("team-maple.zip"));
  const own = small("flask-clinic/app.py");
  const renamed = own.replace(/\b([a-z_]{4,})\b/g, (w) => (new RegExp(`(def ${w}\\b|^\\s*${w} = )`, "m").test(own) ? `${w}_neu` : w));
  expect(renamed).not.toBe(own);
  await send(boss, h, { River: river, "River copy": river, Maple: maple, "Maple zipped again": again(maple), Clinic: zip({ "app.py": own }), "Clinic renamed": zip({ "app.py": renamed }), Alone: project("alone") });
  await close(boss, h);
  expect(statuses(h)).toEqual({ Alone: "QUEUED", Clinic: "ON_HOLD", "Clinic renamed": "ON_HOLD", Maple: "ON_HOLD", "Maple zipped again": "ON_HOLD", River: "ON_HOLD", "River copy": "ON_HOLD" });
  expect(await pairs(h)).toEqual(["Clinic+Clinic renamed PLAGIARISM", "Maple+Maple zipped again DUPLICATE", "River+River copy DUPLICATE"]);
  await boss.page.goto(`/h/${h.id}/plagiarism`);
  await expect(boss.page.getByText("Same files")).toHaveCount(2);
  await shot(boss.page, "E2-matches", true);
  actual((await matches(h)).map((m) => `${m.a.team_name} and ${m.b.team_name}: ${m.reason} ${m.similarity}%`).join(", "));
});

test("E3 A held project makes no request, even if its status is changed in the database", async () => {
  expected("0 requests for both held projects after setting them to QUEUED by force, with a job in the queue.");
  const h = await hackathon(boss, "E3");
  const ids = await send(boss, h, { One: project("same"), Two: project("same"), Good: project("good", "A=82 B=85") });
  await close(boss, h);
  await start(boss, h);
  await idle(h);
  force(`UPDATE submissions SET status = 'QUEUED' WHERE id IN ('${ids.One}', '${ids.Two}'); INSERT INTO jobs (hackathon_id, submission_id, kind, round, state) VALUES ('${h.id}', '${ids.One}', 'EVALUATE', 1, 'QUEUED'), ('${h.id}', '${ids.Two}', 'EVALUATE', 1, 'QUEUED');`);
  await idle(h);
  const used = db<{ team: string; n: number }>(`SELECT s.team_name team, count(u.id) n FROM submissions s LEFT JOIN llm_usage u ON u.submission_id = s.id WHERE s.hackathon_id = '${h.id}' GROUP BY 1 ORDER BY 1`);
  expect(used).toEqual([{ team: "Good", n: 2 }, { team: "One", n: 0 }, { team: "Two", n: 0 }]);
  expect(one<{ n: number }>(`SELECT count(*) n FROM model_runs WHERE submission_id IN ('${ids.One}', '${ids.Two}')`).n).toBe(0);
  actual("One 0, Two 0, Good 2 requests.");
  proof("test_gate: flagged_projects_make_zero_llm_calls");
});

test("E4 The same team uploading twice is a choice, not plagiarism", async () => {
  expected("No match. The Admin chooses on the screen, and only that version is evaluated.");
  const { page } = boss;
  const h = await hackathon(boss, "E4");
  await send(boss, h, { Ant: project("ant", "A=60 B=61") });
  await send(boss, h, { "ANT ": project("ant", "A=82 B=85") });
  await idle(h);
  await boss.json(`${h.base}/close`, "POST");
  await idle(h);
  await page.goto(`/h/${h.id}/projects`);
  await page.getByRole("link", { name: "Ant" }).first().click();
  await shot(page, "E4-choose", true);
  await page.getByRole("button", { name: "Keep version 2" }).click();
  await expect(page.getByText("Kept", { exact: true })).toBeVisible();
  await idle(h);
  expect(await matches(h)).toEqual([]);
  await start(boss, h);
  await idle(h);
  const rows = db<{ version: number; is_kept: boolean; n: number }>(`SELECT s.version, s.is_kept, count(u.id) n FROM submissions s LEFT JOIN llm_usage u ON u.submission_id = s.id WHERE s.hackathon_id = '${h.id}' GROUP BY 1, 2 ORDER BY 1`);
  expect(rows).toEqual([{ version: 1, is_kept: false, n: 0 }, { version: 2, is_kept: true, n: 2 }]);
  expect((await boss.json(`${h.base}/results`)).items.map((r: { score: number }) => r.score)).toEqual([85]);
  actual("No match, version 2 chosen, 0 requests for version 1, score 85.");
});

test("E5 40% up to 50% is information only, 50% or more goes on hold", async () => {
  expected("41.7% is listed under Similar and evaluated. 55.0% is on hold.");
  const { page } = boss;
  const seen: string[] = [];
  for (const [share, held] of [["30", false], ["50", true]] as const) {
    const h = await hackathon(boss, `E5 ${share}`);
    await send(boss, h, { Original: readFileSync(sample("phase3/library-original.zip")), Partly: readFileSync(sample(`phase3/partly-copied-${share}.zip`)) });
    await close(boss, h);
    const reply = await boss.json(`${h.base}/plagiarism`);
    expect([reply.matches.length, reply.similar.length]).toEqual(held ? [1, 0] : [0, 1]);
    const { similarity } = (held ? reply.matches : reply.similar)[0];
    expect(held ? similarity >= 50 : similarity >= 40 && similarity < 50).toBe(true);
    expect(new Set(Object.values(statuses(h)))).toEqual(new Set([held ? "ON_HOLD" : "QUEUED"]));
    await page.goto(`/h/${h.id}/plagiarism`);
    await expect(page.getByText(`${similarity.toFixed(1)}% similar`)).toBeVisible();
    if (!held) { await expect(page.getByText("Similar, worth a look")).toBeVisible(); await start(boss, h); await idle(h); expect(requests(h)).toBeGreaterThanOrEqual(4); }
    await shot(page, `E5-${share}`);
    seen.push(`${similarity}%: ${held ? "on hold" : "information only, evaluated"}`);
  }
  actual(seen.join(", "));
  proof("test_gate: similarity_rules (exactly 50.0 matches, 49.98 does not), test_similarity: the_limits_for_similar_pairs");
});

test("E6 Starter code and honest projects with the same framework are not flagged", async () => {
  expected("Two teams with the same starter code: no match. Five different Flask projects: no match and nothing from 40%.");
  const starter = small("flask-library/app.py");
  const h = await hackathon(boss, "E6 starter");
  const reply = await boss.api("PUT", `${h.base}/starter`, zip({ "base.py": starter }), { "x-file-name": "starter.zip", "content-type": "application/octet-stream" });
  expect(reply.ok()).toBe(true);
  await send(boss, h, { Ant: project("ant", "", { "base.py": starter }), Bee: project("bee", "", { "base.py": starter }) });
  await close(boss, h);
  expect(await matches(h)).toEqual([]);
  // Without the starter code they would match, so the server never removes it before the Admin has agreed.
  expect((await boss.refused("DELETE", `${h.base}/starter`)).code).toBe("CONFIRM_COMPARE_AGAIN");
  await idle(h);
  expect(await matches(h)).toEqual([]);
  const plain = await hackathon(boss, "E6 without");
  await send(boss, plain, { Ant: project("ant", "", { "base.py": starter }), Bee: project("bee", "", { "base.py": starter }) });
  await close(boss, plain);
  expect(await matches(plain)).toHaveLength(1);
  const flask = await hackathon(boss, "E6 Flask");
  await send(boss, flask, Object.fromEntries(["clinic", "habits", "library", "parking", "recipes"].map((n) => [n, zip({ "app.py": small(`flask-${n}/app.py`) })])));
  await close(boss, flask);
  const found = await boss.json(`${flask.base}/plagiarism`);
  expect([found.matches.length, found.similar.length]).toEqual([0, 0]);
  expect(new Set(Object.values(statuses(flask)))).toEqual(new Set(["QUEUED"]));
  actual("With starter code 0 matches, without it 1. Five Flask projects, 10 pairs, 0 matches and 0 similar.");
});

test("E7 The comparison marks the same code, and each team gets its own decision with a reason", async () => {
  expected("The marked lines on both sides are really the same code. 29 characters are refused, 30 work. One decision does not change the other team.");
  const { page } = boss;
  const h = await hackathon(boss, "E7");
  await send(boss, h, { River: readFileSync(sample("team-river.zip")), Cedar: readFileSync(sample("team-cedar-renamed-copy.zip")) });
  await close(boss, h);
  await page.goto(`/h/${h.id}/plagiarism`);
  await page.getByRole("link", { name: /^Compare/ }).click();
  const river = page.getByRole("region", { name: "Decision for River" }), cedar = page.getByRole("region", { name: "Decision for Cedar" });
  await river.getByLabel(/^Clear/).check();
  await river.getByLabel("Reason").fill("x".repeat(29));
  await river.getByRole("button", { name: /^Save decision/ }).click();
  await expect(river.getByText("Write at least 30 characters.")).toBeVisible();
  expect((await decide(h, "River", "CLEAR", "x".repeat(29))).status()).toBe(422);
  expect(statuses(h)).toEqual({ Cedar: "ON_HOLD", River: "ON_HOLD" });
  await river.getByLabel("Reason").fill("x".repeat(30));
  await river.getByRole("button", { name: /^Save decision/ }).click();
  await expect(river.getByText("Cleared")).toBeVisible();
  await expect(cedar.getByText("On hold")).toBeVisible();
  await shot(page, "E7-compare", true);
  expect(statuses(h)).toEqual({ Cedar: "ON_HOLD", River: "QUEUED" });
  const [m] = await matches(h);
  const code = await boss.json(`${h.base}/plagiarism/${m!.id}/code`);
  // The shape of a line: every name becomes x. Renamed copies must have the same shapes on both sides.
  const shape = (l: string) => l.replace(/#.*/, "").replace(/[A-Za-z_]\w*/g, "x").replace(/\s+/g, "");
  const region = code.regions[0];
  const lines = (text: string[], parts: number[][]) => parts.flatMap(([from, to]) => text.slice(from! - 1, to)).map(shape).filter((l) => l.length > 3);
  const [left, right] = [lines(code.code_a, region.lines_a), lines(code.code_b, region.lines_b)];
  const same = left.filter((l) => right.includes(l)).length / left.length;
  expect(left.length).toBeGreaterThan(10);
  expect(same).toBeGreaterThan(0.9);
  expect(one<{ reason: string }>(`SELECT reason FROM plagiarism_decisions d JOIN submissions s ON s.id = d.submission_id WHERE s.hackathon_id = '${h.id}'`).reason).toBe("x".repeat(30));
  actual(`Similarity ${m!.similarity}%. River cleared, Cedar still on hold. Of ${left.length} marked lines, ${(same * 100).toFixed(0)}% have the same shape on the other side.`);
  proof("test_gate: matching_code_is_shown_for_both_sides, both_teams_are_held_and_decided_separately");
});

test("E8 A cleared team is evaluated, a disqualified one gets no score and no place", async () => {
  expected("River has a score and rank 1. Birch is disqualified with 0 requests, no score and no rank.");
  const { page } = boss;
  const h = await hackathon(boss, "E8");
  await send(boss, h, { River: project("river", "A=82 B=85"), Birch: project("river", "A=82 B=85") });
  await close(boss, h);
  expect((await decide(h, "River", "CLEAR")).ok()).toBe(true);
  expect((await decide(h, "Birch", "DISQUALIFY")).ok()).toBe(true);
  await start(boss, h);
  await idle(h);
  const rows = Object.fromEntries((await boss.json(`${h.base}/results`)).items.map((r: { team_name: string; status: string; score: number; rank: number }) => [r.team_name, [r.status, r.score, r.rank]]));
  expect(rows).toEqual({ River: ["AUTO_FINALISED", 85, 1], Birch: ["DISQUALIFIED", null, null] });
  expect(requests(h)).toBe(2);
  await page.goto(`/h/${h.id}/results?has=score&sort=rank`);
  await expect(page.getByRole("row", { name: /River/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Birch/ })).toHaveCount(0);
  await shot(page, "E8-board");
  actual("River 85 and rank 1, Birch without requests, score and rank.");
});

test("E9 A late copy withdraws the score of the project it matches", async () => {
  expected("After the late upload both are on hold, the old score no longer counts, and the leaderboard is empty.");
  const { page } = boss;
  const h = await hackathon(boss, "E9");
  const { River } = await evaluated(boss, h, { River: project("river", "A=82 B=85"), Other: project("other", "A=60 B=61") });
  expect((await boss.json(`${h.base}/submissions/${River}`)).score).toBe(85);
  expect((await boss.upload(h.id, "Late", project("river", "A=82 B=85"))).status()).toBe(409); // Only with a confirmation.
  expect((await boss.upload(h.id, "Late", project("river", "A=82 B=85"), "late.zip", true)).status()).toBe(201);
  await idle(h);
  expect(statuses(h)).toEqual({ Late: "ON_HOLD", Other: "AUTO_FINALISED", River: "ON_HOLD" });
  expect(one<{ n: number }>(`SELECT count(*) n FROM verifications WHERE submission_id = '${River}' AND superseded_at IS NULL`).n).toBe(0);
  expect((await boss.json(`${h.base}/submissions/${River}`)).score).toBeNull();
  await page.goto(`/h/${h.id}/results?has=score&sort=rank`);
  await expect(page.getByRole("row", { name: /Other/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /River|Late/ })).toHaveCount(0);
  await shot(page, "E9-late");
  expect(requests(h)).toBe(4);
  actual("Both on hold, score 85 withdrawn but kept in the history, 0 requests for the late project.");
  proof("test_gate: late_copy_withdraws_a_project_that_was_already_scored");
});

test("E10 Four teams with the same code", async () => {
  expected("All four on hold with 6 pairs. One is cleared for all its matches, three are disqualified, and only the cleared one is evaluated.");
  const { page } = boss;
  const h = await hackathon(boss, "E10");
  await send(boss, h, Object.fromEntries(["Ant", "Bee", "Cat", "Dog"].map((t) => [t, project("same", "A=82 B=85")])));
  await close(boss, h);
  expect(new Set(Object.values(statuses(h)))).toEqual(new Set(["ON_HOLD"]));
  expect(await matches(h)).toHaveLength(6);
  await page.goto(`/h/${h.id}/plagiarism`);
  await expect(page.getByRole("link", { name: /^Compare/ })).toHaveCount(6);
  await shot(page, "E10-four", true);
  expect((await decide(h, "Ant", "CLEAR")).ok()).toBe(true);
  expect(statuses(h)).toEqual({ Ant: "QUEUED", Bee: "ON_HOLD", Cat: "ON_HOLD", Dog: "ON_HOLD" });
  for (const t of ["Bee", "Cat", "Dog"]) expect((await decide(h, t, "DISQUALIFY")).ok()).toBe(true);
  await start(boss, h);
  await idle(h);
  expect(statuses(h)).toEqual({ Ant: "AUTO_FINALISED", Bee: "DISQUALIFIED", Cat: "DISQUALIFIED", Dog: "DISQUALIFIED" });
  expect(requests(h)).toBe(2);
  actual("6 pairs, 4 decisions, 2 requests, all for Ant.");
});

test("E11 If the check itself fails, nothing is evaluated", async () => {
  expected("After a failure inside the check: tried again, then shown to the Admin as failed. No project is queued, Start is refused, 0 requests. After the repair it works.");
  const { page } = boss;
  const h = await hackathon(boss, "E11");
  const ids = await send(boss, h, { One: project("same"), Two: project("same"), Good: project("good") });
  await idle(h);
  force(`CREATE TABLE IF NOT EXISTS walk_keep AS SELECT submission_id, sources FROM packed_files WHERE submission_id = '${ids.One}'; UPDATE packed_files SET sources = 'broken' WHERE submission_id = '${ids.One}'`);
  await boss.json(`${h.base}/close`, "POST");
  await expect.poll(() => one<{ state: string }>(`SELECT state FROM jobs WHERE hackathon_id = '${h.id}' AND kind = 'CHECK' ORDER BY id DESC LIMIT 1`).state, { timeout: 60_000 }).toBe("FAILED");
  expect(new Set(Object.values(statuses(h)))).toEqual(new Set(["PACKED"]));
  const no = await boss.refused("POST", `${h.base}/evaluation`, { projects: 3 });
  expect(no.status).toBe(409);
  expect(requests(h)).toBe(0);
  await page.goto(`/h/${h.id}/queue`);
  await expect(page.getByText("The check for copies is not finished.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await shot(page, "E11-failed");
  force(`UPDATE packed_files p SET sources = k.sources FROM walk_keep k WHERE k.submission_id = p.submission_id; DROP TABLE walk_keep`);
  await page.getByRole("button", { name: "Try again" }).click();
  await idle(h);
  expect(statuses(h)).toEqual({ Good: "QUEUED", One: "ON_HOLD", Two: "ON_HOLD" });
  actual(`3 attempts, then failed. Start refused: ${no.message} After the repair: one queued, two on hold.`);
  proof("test_gate: a_failed_check_evaluates_nothing");
});
