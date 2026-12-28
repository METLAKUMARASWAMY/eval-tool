import { test } from "@playwright/test";
import { CRITERION, type Hack, Person, REASON, actual, admin, db, evaluated, expect, expected, force, hackathon, idle, one, person, proof, review, shot, statuses } from "./walk";
import { project } from "./zip";

let boss: Person;
test.beforeAll(async ({ browser }) => { boss = await admin(browser); });
/** As if the real judges had marked it. Only in this temporary database, and still only the fake server was asked. */
const pretendLive = (h: Hack) => force(`SET session_replication_role = replica; UPDATE model_runs r SET mode = 'live' FROM submissions s WHERE s.id = r.submission_id AND s.hackathon_id = '${h.id}'; UPDATE hackathons SET evaluation_setup = evaluation_setup || '{"mode": "live"}' WHERE id = '${h.id}'`);

test("K1 Publishing is refused while anything is open, and says what is left", async () => {
  expected("The page and the server name each open thing: 1 not finished, 2 on hold, 1 needs a review. The button is off.");
  const h = await hackathon(boss, "K1");
  const ids = await evaluated(boss, h, { Good: project("goodd", "A=82 B=85"), Gap: project("gappp", "A=70,70 B=85,85"), H1: project("heldd"), H2: project("heldd"), Wait: project("waitt", "A=80 B=81") });
  pretendLive(h);
  force(`UPDATE submissions SET status = 'QUEUED' WHERE id = '${ids.Wait}'; UPDATE verifications SET superseded_at = now() WHERE submission_id = '${ids.Wait}'`);
  const { page } = boss;
  await page.goto(`/h/${h.id}/publish`);
  for (const text of ["1 project is not finished.", "2 projects are on hold.", "1 project needs a review by a person."]) await expect(page.getByText(text)).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish results" })).toBeDisabled();
  await shot(page, "K1-blocked");
  const no = await boss.refused("POST", `${h.base}/publish`, { projects: 1 });
  expect(no.status).toBe(409);
  expect(one<{ status: string }>(`SELECT status FROM hackathons WHERE id = '${h.id}'`).status).toBe("CLOSED");
  actual(no.message);
  proof("test_publishing: blocked_until_everything_is_finished, every_unfinished_status_blocks, an_open_choice_between_uploads_blocks, a_failed_job_blocks");
});

let live: Hack, liveIds: Record<string, string>;
test("K2 Test results can never be published, simulated live results can", async ({ browser }) => {
  expected("Test mode: refused with the reason. After making the results of the temporary copy look live: published on the screen, and a Viewer sees the scores.");
  live = await hackathon(boss, "K2");
  liveIds = await evaluated(boss, live, { Ant: project("anttt", "A=82 B=85"), Gap: project("gappq", "A=70,70 B=85,85") });
  expect((await review(boss, live, liveIds.Gap!, [30, 20], ["a", "b"])).status()).toBe(201);
  const no = await boss.refused("POST", `${live.base}/publish`, { projects: 2 });
  expect(no.status).toBe(409);
  expect(no.message).toContain("They can never be published");
  const viewer = await person(browser, boss, "VIEWER", "K Viewer", [live.id]);
  const seen = async () => (await viewer.json(`${live.base}/results`)).items.map((r: { score: number | null }) => r.score);
  expect(await seen()).toEqual([null, null]);
  pretendLive(live);
  const { page } = boss;
  await page.goto(`/h/${live.id}/publish`);
  await expect(page.getByText("Ready to publish")).toBeVisible();
  await page.getByRole("button", { name: "Publish results" }).click();
  await shot(page, "K2-publish");
  await page.getByRole("dialog").getByRole("button", { name: "Publish results" }).click();
  await expect(page.getByText(/were published on/)).toBeVisible();
  expect(statuses(live)).toEqual({ Ant: "PUBLISHED", Gap: "PUBLISHED" });
  expect(await seen()).toEqual([85, 50]);
  await viewer.page.goto(`/h/${live.id}/results?has=score&sort=rank`);
  await expect(viewer.page.getByRole("row", { name: /Ant/ })).toContainText("85.0");
  await expect(viewer.page.getByText("Published", { exact: true }).first()).toBeVisible();
  await expect(viewer.page.getByText("Provisional", { exact: true })).toHaveCount(0);
  await shot(viewer.page, "K2-viewer");
  actual(`Test mode: "${no.message}" Simulated live: published, the Viewer went from no scores to 85.0 and 50.0.`);
  proof("test_publishing: test_mode_can_never_be_published");
});

test("K3 After publishing everything is read-only", async () => {
  expected("409 for reviews, rubric, statement, uploads, starter code, budget, name and a second publish. The database is the same before and after.");
  // Found again in the database, so this check also works on its own.
  live ??= one<Hack>("SELECT id, name, '/hackathons/' || id base, (SELECT id FROM rubrics WHERE hackathon_id = h.id AND status = 'ACTIVE') rubric FROM hackathons h WHERE name LIKE 'K2 %' AND status = 'PUBLISHED' ORDER BY created_at DESC LIMIT 1");
  liveIds ??= Object.fromEntries(db<{ t: string; id: string }>(`SELECT team_name t, id FROM submissions WHERE hackathon_id = '${live.id}'`).map((r) => [r.t, r.id]));
  const state = () => JSON.stringify(db(`SELECT (SELECT json_agg(v ORDER BY v.id) FROM verifications v JOIN submissions s ON s.id = v.submission_id WHERE s.hackathon_id = h.id) v, (SELECT json_agg(r ORDER BY r.id) FROM manual_reviews r JOIN submissions s ON s.id = r.submission_id WHERE s.hackathon_id = h.id) r, (SELECT json_agg(p ORDER BY p.id) FROM problem_versions p WHERE p.hackathon_id = h.id) p, (SELECT json_agg(c ORDER BY c.id) FROM rubric_criteria c JOIN rubrics x ON x.id = c.rubric_id WHERE x.hackathon_id = h.id) c, h.name, h.status FROM hackathons h WHERE h.id = '${live.id}'`));
  const before = state();
  const b = live.base;
  const tries: [string, string, unknown?][] = [["POST", `${b}/rubrics`, {}], ["PUT", `${b}/rubrics/${live.rubric}`, { criteria: [{ name: "X", max_marks: 100, ...CRITERION }] }], ["POST", `${b}/rubrics/${live.rubric}/archive`], ["PUT", `${b}/problem`, { text: "New", confirmed: true, projects: 2, reason: REASON }], ["PATCH", b, { name: "New name" }], ["PUT", `${b}/evaluation/budget`, { max_budget_usd: 5 }], ["POST", `${b}/evaluation/cancel`], ["POST", `${b}/publish`, { projects: 2 }], ["POST", `${b}/submissions/${liveIds.Ant}/keep`]];
  const seen: string[] = [];
  for (const [m, p, data] of tries) { const no = await boss.refused(m, p, data); expect(no.status, `${m} ${p}`).toBe(409); seen.push(p.replace(b, "").replace(/[0-9a-f-]{36}/g, "…") || "name"); }
  expect((await review(boss, live, liveIds.Gap!, [60, 40], ["a", "b"])).status()).toBe(409);
  for (const late of [false, true]) expect((await boss.upload(live.id, "Late", project("latee"), "l.zip", late)).status()).toBe(409);
  expect((await boss.api("PUT", `${b}/starter`, project("start"), { "x-file-name": "s.zip", "content-type": "application/octet-stream" })).status()).toBe(409);
  expect(state()).toBe(before);
  await boss.page.goto(`/h/${live.id}/setup`);
  await expect(boss.page.getByText("The results are published, so the problem statement cannot change.")).toBeVisible();
  await shot(boss.page, "K3-setup", true);
  actual(`${tries.length + 4} tries refused: ${seen.join(", ")}, review, uploads, starter code. Nothing changed in the database.`);
  proof("test_publishing: nothing_can_change_after_publishing");
});

test("K4 The audit log records who, when and what, and finds changed and deleted entries", async () => {
  expected("Every important action of this walkthrough is there with a person or the server, a time and values. A changed and a deleted entry are found, and after the repair the log is complete again.");
  const h = await hackathon(boss, "K4");
  await evaluated(boss, h, { Gap: project("kfour", "A=70,70 B=85,85") }).then((ids) => review(boss, h, ids.Gap!, [1, 2], ["a", "b"]));
  await boss.json(`${h.base}/evaluation/budget`, "PUT", { max_budget_usd: 7 });
  // Only an evaluation with open work can be cancelled, so a late project comes first.
  expect((await boss.upload(h.id, "Late", project("klate"), "late.zip", true)).status()).toBe(201);
  await boss.json(`${h.base}/evaluation/cancel`, "POST");
  expect(one(`SELECT after->>'projects_waiting' waiting, reason FROM audit_log WHERE action = 'EVALUATION_CANCELLED' AND hackathon_id = '${h.id}'`)).toMatchObject({ waiting: "0" });
  await idle(h);
  const must = ["LOGIN", "LOGIN_FAILED", "USER_CREATED", "USER_UPDATED", "ROLE_CHANGED", "PASSWORD_CHANGED", "PASSWORD_RESET", "HACKATHON_CREATED", "HACKATHON_CLOSED", "RUBRIC_CHANGED", "RUBRIC_ACTIVATED", "PROJECT_UPLOADED", "UPLOAD_REJECTED", "PROJECT_ON_HOLD", "PLAGIARISM_CLEARED", "PROJECT_DISQUALIFIED", "EVALUATION_STARTED", "EVALUATION_CANCELLED", "BUDGET_CHANGED", "PROJECT_AUTO_FINALISED", "PROJECT_NEEDS_REVIEW", "REVIEW_SUBMITTED", "REVIEW_CHANGED", "REPORT_DOWNLOADED", "RESULTS_EXPORTED", "RESULTS_PUBLISHED", "PROBLEM_CHANGED", "STARTER_CODE_CHANGED", "MEMBER_ADDED"];
  const found = db<{ action: string }>("SELECT DISTINCT action FROM audit_log").map((r) => r.action);
  expect(must.filter((m) => !found.includes(m))).toEqual([]);
  const row = one<{ actor: string; before: object; after: object; at: string }>(`SELECT u.email actor, before, after, at FROM audit_log a JOIN users u ON u.id = a.actor_id WHERE action = 'BUDGET_CHANGED' AND hackathon_id = '${h.id}'`);
  expect(row).toMatchObject({ actor: boss.email, before: { budget_usd: null }, after: { budget_usd: "7" } });
  const { page } = boss;
  await page.goto("/audit");
  const verify = async () => { await page.getByRole("button", { name: "Check the log" }).click(); };
  await verify();
  await expect(page.getByText(/No changed or deleted entries/)).toBeVisible();
  const total = one<{ n: number }>("SELECT count(*) n FROM audit_log").n;
  const [mid, last] = [Math.floor(total / 2), one<{ id: number }>("SELECT max(id) id FROM audit_log").id];
  force(`DROP TABLE IF EXISTS walk_log; CREATE TABLE walk_log AS SELECT * FROM audit_log; SET session_replication_role = replica; UPDATE audit_log SET reason = 'forged' WHERE id = ${mid}; DELETE FROM audit_log WHERE id = ${mid + 10}; DELETE FROM audit_log WHERE id = ${last}`);
  await verify();
  for (const text of [`Entry ${mid} was changed after it was written.`, `Something directly before entry ${mid + 11} was deleted or replaced.`, `Entries after ${last - 1}, the newest ones, were deleted or replaced.`]) await expect(page.getByText(text)).toBeVisible();
  await shot(page, "K4-tampered");
  force(`SET session_replication_role = replica; UPDATE audit_log a SET reason = w.reason FROM walk_log w WHERE w.id = a.id AND a.id = ${mid}; INSERT INTO audit_log OVERRIDING SYSTEM VALUE SELECT * FROM walk_log WHERE id IN (${mid + 10}, ${last}); DROP TABLE walk_log`);
  await verify();
  await expect(page.getByText(/No changed or deleted entries/)).toBeVisible();
  actual(`${found.length} kinds of actions in ${total} entries, all ${must.length} important ones. The change, the gap and the missing end were named.`);
  proof("test_audit: changed_and_deleted_entries_are_found, a_saved_code_finds_even_a_perfect_forgery");
});
