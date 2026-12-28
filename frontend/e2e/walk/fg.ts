import { spawn } from "node:child_process";
import { expect } from "@playwright/test";
import { type Hack, db, force, inside, one } from "./walk";

export interface Sent { model: string; messages: { role: string; content: string }[] }
/** What the fake server really received, newest last. */
export const sent = () => JSON.parse(inside("worker", ["python", "-c", "import urllib.request as u; print(u.urlopen('http://fake-llm:9000/requests').read().decode())"])) as Sent[];
export const about = (word: string) => sent().filter((r) => r.messages[1]!.content.includes(`${word}_1(data.`));
export interface Check { round: number; a: number | null; b: number | null; gap: number | null; outcome: string; reasons: string[]; final: number | null }
export const checks = (id: string) => db<Check>(`SELECT round, total_a::float a, total_b::float b, gap::float gap, outcome, reasons, final_score::float final FROM verifications WHERE submission_id = '${id}' AND superseded_at IS NULL ORDER BY round`);
export const usage = (id: string) => db<{ judge: string; round: number; attempt: number; result: string }>(`SELECT judge, round, attempt, result FROM llm_usage WHERE submission_id = '${id}' ORDER BY id`);
/** Holds the lock of a hackathon, so that a stage waits in the middle of its work. Returns how to let go. */
export function hold(h: Hack, seconds = 25) {
  const child = spawn("docker", ["exec", "-i", `${process.env.WALK_PROJECT}-db-1`, "psql", "-U", "postgres", "-d", "calibo", "-c", `BEGIN; SELECT 1 FROM hackathons WHERE id = '${h.id}' FOR UPDATE; SELECT pg_sleep(${seconds}); COMMIT;`], { stdio: "ignore" });
  return () => { force("SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE query LIKE '%pg_sleep%' AND pid <> pg_backend_pid()"); child.kill(); };
}
export async function running(h: Hack, kind: string) {
  await expect.poll(() => one<{ n: number }>(`SELECT count(*) n FROM jobs WHERE hackathon_id = '${h.id}' AND kind = '${kind}' AND state = 'RUNNING'`).n, { timeout: 60_000, intervals: [20] }).toBeGreaterThan(0);
}
