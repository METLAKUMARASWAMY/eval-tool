import { execFileSync } from "node:child_process";
import { test } from "@playwright/test";
import { type Person, actual, admin, db, expect, expected, proof, shot } from "./walk";

/** Section 10 of MASTER_PROMPT.md. Q2 to Q6 are scripts of their own: scripts/walkthrough-report.py run. */
let boss: Person;
test.beforeAll(async ({ browser }) => { boss = await admin(browser); });

test("Q1 The demo: two hackathons with different rubrics, all four paths, a rubric change and reports", async () => {
  test.setTimeout(400_000);
  expected("scripts/add-demo.sh adds both. In the second: final in round 1, final in round 2, decided by a person, on hold without any request. The rubric changed after the start and everything was marked again. TXT and PDF can be downloaded.");
  if (!db("SELECT 1 a FROM hackathons WHERE name LIKE 'DEMO 2%'").length) execFileSync("../scripts/add-demo.sh", ["-p", process.env.WALK_PROJECT!, "--env-file", process.env.WALK_ENV!], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const rows = db<{ hackathon: string; team: string; status: string; id: string; h: string; requests: number; round: number | null; final: number | null }>(`SELECT h.name hackathon, h.id h, s.id, s.team_name team, s.status, (SELECT count(*) FROM llm_usage u WHERE u.submission_id = s.id) requests,
    (SELECT max(v.round) FROM verifications v JOIN rubrics r ON r.id = v.rubric_id WHERE v.submission_id = s.id AND r.status = 'ACTIVE') round FROM submissions s JOIN hackathons h ON h.id = s.hackathon_id WHERE h.name LIKE 'DEMO%' ORDER BY 1, 4`);
  const second = rows.filter((r) => r.hackathon.startsWith("DEMO 2"));
  expect(second.map((r) => [r.team, r.status, r.round, r.requests])).toEqual([
    ["Agreed in round 1", "AUTO_FINALISED", 1, 4], ["Agreed in round 2", "AUTO_FINALISED", 2, 8], ["Decided by a person", "MANUALLY_FINALISED", 2, 8], ["On hold, first team", "ON_HOLD", null, 0], ["On hold, second team", "ON_HOLD", null, 0]]);
  expect(new Set(rows.filter((r) => !r.hackathon.startsWith("DEMO 2")).map((r) => r.status)).size).toBe(6);
  const rubrics = db<{ name: string; version: number; status: string; marks: string }>("SELECT h.name, r.version, r.status, string_agg(c.name || ' ' || c.max_marks::int, ', ' ORDER BY c.position) marks FROM rubrics r JOIN rubric_criteria c ON c.rubric_id = r.id JOIN hackathons h ON h.id = r.hackathon_id WHERE h.name LIKE 'DEMO%' GROUP BY h.name, r.id ORDER BY 1, 2");
  expect(rubrics.map((r) => [r.name, r.version, r.status, r.marks.split(", ").length])).toEqual([["DEMO - sample data", 1, "ACTIVE", 3], ["DEMO 2 - another rubric", 1, "ARCHIVED", 6], ["DEMO 2 - another rubric", 2, "ACTIVE", 6]]);
  expect(rubrics[1]!.marks).not.toBe(rubrics[2]!.marks);
  const { h, id } = second[2]!;
  const reports = `/hackathons/${h}/submissions/${id}/report`;
  const txt = await (await boss.api("GET", `${reports}/txt`)).text(), pdf = await (await boss.api("GET", `${reports}/pdf`)).body();
  expect(txt).toContain("77.5");
  expect(txt).toContain("judge A was too strict");
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  await boss.page.goto(`/h/${h}/dashboard`);
  await expect(boss.page.getByRole("heading", { level: 1 })).toBeVisible();
  await shot(boss.page, "Q1-demo-2", true);
  actual(`${rows.length} projects. ${second.map((r) => `${r.team}: ${r.status}, ${r.requests} requests`).join(". ")}. Rubric version 1 archived, version 2 used: ${rubrics[2]!.marks}. Report with 77.5 marks as TXT (${txt.length} characters) and PDF (${pdf.length} bytes).`);
  proof("tools/seed/demo.py");
});
