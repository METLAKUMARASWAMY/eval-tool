import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { type APIResponse, type Browser, type BrowserContext, type Page, expect, test as base } from "@playwright/test";
import { email as adminEmail, password as adminPassword, signIn, words } from "../helpers";

export { adminEmail, adminPassword, expect, signIn, words };
const project = process.env.WALK_PROJECT ?? "";
const root = fileURLToPath(new URL("../../../", import.meta.url));
export const SHOTS = `${process.env.WALK_OUT}/shots`;
export const sample = (name: string) => `${root}samples/${name}`;
const docker = (args: string[], input?: string) => execFileSync("docker", args, { input, encoding: "utf8", maxBuffer: 256e6, stdio: ["pipe", "pipe", "pipe"] });

/** What the database of the temporary copy really stores. Each row is an object. */
export function db<T = Record<string, unknown>>(sql: string): T[] {
  const text = docker(["exec", "-i", `${project}-db-1`, "psql", "-U", "postgres", "-d", "calibo", "-At", "-v", "ON_ERROR_STOP=1"], `SELECT coalesce(json_agg(t), '[]') FROM (${sql}) t`);
  return JSON.parse(text) as T[];
}
export const one = <T = Record<string, unknown>>(sql: string) => db<T>(sql)[0]!;
/** Changes the temporary database directly, as somebody with full control of it could. */
export const force = (sql: string) => docker(["exec", "-i", `${project}-db-1`, "psql", "-U", "postgres", "-d", "calibo", "-v", "ON_ERROR_STOP=1"], sql);
export const container = (action: "stop" | "start" | "kill" | "restart", name: string) => docker([action, `${project}-${name}-1`]);
export const inside = (name: string, args: string[], input?: string) => docker(["exec", "-i", `${project}-${name}-1`, ...args], input);
export const logs = (name: string) => execFileSync("sh", ["-c", `docker logs ${project}-${name}-1 2>&1`], { encoding: "utf8", maxBuffer: 256e6 });
export const compose = (args: string[]) => docker(["compose", "-p", project, "--env-file", process.env.WALK_ENV!, "-f", `${root}docker-compose.yml`, ...args]);

/** The web server looks up the address of a restarted API every 5 seconds. Until then the app says that the server is starting. */
export const answers = (page: Page) => expect.poll(async () => (await page.request.get("/api/v1/health").catch(() => null))?.status(), { timeout: 30_000 }).toBe(200);

/** Writes down what was expected and what was really seen, for RESULTS.md. */
export const expected = (text: string) => base.info().annotations.push({ type: "expected", description: text });
export const actual = (text: string) => base.info().annotations.push({ type: "actual", description: text });
export const proof = (text: string) => base.info().annotations.push({ type: "proof", description: text });
export async function shot(page: Page, name: string, fullPage = false) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
  proof(`shots/${name}.png`);
}

export type Role = "ADMIN" | "REVIEWER" | "VIEWER";
/** A person with an own browser. Calls to the API use the same cookies as the page. */
export class Person {
  constructor(readonly context: BrowserContext, readonly page: Page, readonly id: string, readonly email: string, readonly password: string) {}
  async api(method: string, path: string, data?: unknown, headers: Record<string, string> = {}): Promise<APIResponse> {
    const csrf = (await this.context.cookies()).find((c) => c.name === "csrf_token")?.value ?? "";
    return this.context.request.fetch(`/api/v1${path}`, { method, data: data as never, headers: { "x-csrf-token": csrf, ...headers }, timeout: 60_000 });
  }
  async json<T = any>(path: string, method = "GET", data?: unknown): Promise<T> {
    const reply = await this.api(method, path, data);
    expect(reply.ok(), `${method} ${path}: ${reply.status()} ${reply.ok() ? "" : await reply.text()}`).toBe(true);
    return (reply.status() === 204 ? null : await reply.json()) as T;
  }
  /** The status and the message of a refused request. */
  async refused(method: string, path: string, data?: unknown) {
    const reply = await this.api(method, path, data);
    const body = await reply.json().catch(() => ({}));
    return { status: reply.status(), code: body.error?.code as string, message: body.error?.message as string };
  }
  async upload(hackathon: string, team: string, data: Buffer | string, name = "project.zip", late = false) {
    return this.api("POST", `/hackathons/${hackathon}/submissions${late ? "?late=true" : ""}`, typeof data === "string" ? readFileSync(data) : data, { "x-team-name": encodeURIComponent(team), "x-file-name": encodeURIComponent(name), "content-type": "application/octet-stream" });
  }
}

export async function admin(browser: Browser): Promise<Person> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, adminEmail, adminPassword);
  await expect(page.getByRole("heading", { name: "Hackathons" })).toBeVisible();
  return new Person(context, page, one<{ id: string }>(`SELECT id FROM users WHERE email = '${adminEmail}'`).id, adminEmail, adminPassword);
}

/** Creates an account through the API and signs in as that person, who chooses an own password. */
export async function person(browser: Browser, boss: Person, role: Role, name: string, hackathons: string[] = []): Promise<Person> {
  const [email, temporary, own] = [`${role.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}@example.com`, words(), words()];
  const { id } = await boss.json("/users", "POST", { name, email, role, temporary_password: temporary });
  for (const h of hackathons) await boss.json(`/hackathons/${h}/members/${id}`, "PUT");
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email, temporary);
  await page.getByLabel("Temporary password").fill(temporary);
  await page.getByLabel("New password", { exact: true }).fill(own);
  await page.getByLabel("Repeat new password").fill(own);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByRole("heading", { name: "Hackathons" })).toBeVisible();
  return new Person(context, page, id, email, own);
}

export const CRITERION = { description: "What to look at", low: "Little", medium: "Some", high: "All" };
export interface Hack { id: string; name: string; base: string; rubric: string }
/** A hackathon that is open for uploads, made through the API. */
export async function hackathon(boss: Person, name: string, marks: Record<string, number> = { "Working product": 60, "Code quality": 40 }, statement = "Build something that helps people in your city."): Promise<Hack> {
  const full = `${name} ${crypto.randomUUID().slice(0, 4)}`;
  const { id } = await boss.json("/hackathons", "POST", { name: full, problem_statement: statement, confirmed: true });
  const base = `/hackathons/${id}`;
  const { id: rubric } = await boss.json(`${base}/rubrics`, "POST", {});
  await boss.json(`${base}/rubrics/${rubric}`, "PUT", { criteria: Object.entries(marks).map(([n, m]) => ({ name: n, max_marks: m, ...CRITERION })) });
  await boss.json(`${base}/rubrics/${rubric}/activate`, "POST");
  await boss.json(`${base}/open`, "POST");
  return { id, name: full, base, rubric };
}
export const statuses = (h: Hack) => Object.fromEntries(db<{ team: string; status: string }>(`SELECT team_name team, status FROM submissions WHERE hackathon_id = '${h.id}' AND is_kept IS NOT false ORDER BY team_key`).map((r) => [r.team, r.status]));
/** Waits until no job of the hackathon waits or runs. */
export async function idle(h: Hack, timeout = 120_000) {
  await expect.poll(() => one<{ n: number }>(`SELECT count(*) n FROM jobs WHERE hackathon_id = '${h.id}' AND state IN ('QUEUED','RUNNING')`).n, { timeout, intervals: [300] }).toBe(0);
}
export async function send(boss: Person, h: Hack, projects: Record<string, Buffer | string>): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const [team, data] of Object.entries(projects)) {
    const reply = await boss.upload(h.id, team, data);
    expect(reply.status(), `${team}: ${await reply.text()}`).toBe(201);
    ids[team] = (await reply.json()).id;
  }
  return ids;
}
export async function close(boss: Person, h: Hack) { await idle(h); await boss.json(`${h.base}/close`, "POST"); await idle(h); }
export async function start(boss: Person, h: Hack, more: object = {}) {
  const { plan } = await boss.json(`${h.base}/evaluation`);
  await boss.json(`${h.base}/evaluation`, "POST", { projects: plan.projects, ...more });
}
/** Uploads, closes and evaluates. Returns the IDs of the projects. */
export async function evaluated(boss: Person, h: Hack, projects: Record<string, Buffer | string>) {
  const ids = await send(boss, h, projects);
  await close(boss, h); await start(boss, h); await idle(h);
  return ids;
}
export const requests = (h: Hack) => one<{ n: number }>(`SELECT count(*) n FROM llm_usage WHERE hackathon_id = '${h.id}'`).n;
export const REASON = "The organisers corrected a mistake that every team had seen.";

/** The text of each page of a PDF. Draws the pages into the folder of the screenshots when a name is given. */
export function pdfPages(data: Buffer, name?: string): string[] {
  const folder = mkdtempSync(`${tmpdir()}/walk-pdf-`);
  const file = `${folder}/${name ?? "report"}.pdf`;
  writeFileSync(file, data);
  return JSON.parse(execFileSync(`${root}backend/.venv/bin/python`, [`${root}tools/documents/pdf_text.py`, file, ...(name ? [SHOTS] : [])], { encoding: "utf8", maxBuffer: 64e6 })) as string[];
}
export interface Criterion { id: string; name: string; max_marks: number }
/** Sends a review through the API. `marks` are in the order of the rubric. */
export async function review(who: Person, h: Hack, project: string, marks: number[], reasons: string[], more: Record<string, unknown> = {}) {
  const path = `${h.base}/submissions/${project}/reviews`;
  const state = await who.json(path);
  const current = state.reviews.find((r: { superseded_at: string | null }) => !r.superseded_at);
  const criteria = state.criteria as Criterion[];
  return who.api("POST", path, { started_from: "EMPTY", rubric_version: state.rubric_version, replaces: current?.version ?? 0, items: criteria.map((c, i) => ({ criterion_id: c.id, mark: marks[i], reason: reasons[i] ?? "" })), justification: "I ran through the code and compared it with the level guide.", ...more });
}
