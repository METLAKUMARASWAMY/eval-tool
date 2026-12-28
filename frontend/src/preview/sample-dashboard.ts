/** Made-up data for design previews only. Not included in normal builds. */
import type { Status } from "@/components/ui/badge";
import type { DashboardData, ScoredProject } from "@/features/dashboard/types";
import { gapBetween } from "@/lib/marks";

const FIRST = ["Copper", "Quiet", "Northern", "Paper", "Bright", "Seventh", "Hidden", "Rapid", "Amber", "Silver", "Open", "Curious", "Green", "Midnight"];
const SECOND = ["Lanterns", "Compilers", "Orbit", "Bridge", "Harbour", "Sparrows", "Circuit", "Meridian", "Foundry", "Signal", "Loom", "Parrots", "Kernel", "Tides"];
const LONG = "The Extraordinarily Persistent Builders of Slightly Over-Engineered Canteen Software";

/** The same seed always gives the same numbers. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

interface SampleHackathon { id: string; name: string; seed: number; counts: Partial<Record<Status, number>>; criteria: [string, number][] }

export const SAMPLE_HACKATHONS: SampleHackathon[] = [
  {
    id: "campus", name: "Campus Services Challenge", seed: 11,
    counts: { AUTO_FINALISED: 129, MANUALLY_FINALISED: 22, NEEDS_REVIEW: 14, ON_HOLD: 4, EVALUATING: 1, QUEUED: 26, DISQUALIFIED: 2, FAILED: 2 },
    criteria: [["Problem fit", 20], ["Functionality", 25], ["Code quality", 20], ["Innovation", 15], ["Testing", 10], ["Documentation", 10]],
  },
  {
    id: "health", name: "Health Access Sprint", seed: 29,
    counts: { AUTO_FINALISED: 31, MANUALLY_FINALISED: 5, NEEDS_REVIEW: 3, ON_HOLD: 2, FAILED: 0 },
    criteria: [["Patient benefit", 35], ["Working product", 30], ["Safety and privacy", 25], ["Presentation", 10]],
  },
];

export interface SampleProject { id: string; team: string; status: Status; a: number | null; b: number | null; final: number | null }

export function sampleProjects(hackathon: SampleHackathon): SampleProject[] {
  const next = random(hackathon.seed);
  const bell = () => (next() + next() + next()) / 3;
  const mark = (value: number) => Math.round(Math.min(98, Math.max(22, value)) * 10) / 10;
  const statuses = Object.entries(hackathon.counts).flatMap(([status, n]) => Array<Status>(n).fill(status as Status));
  return statuses.map((status, index) => {
    const team = index === 0 ? LONG : `${FIRST[index % 14]} ${SECOND[(index * 5 + Math.floor(index / 14)) % 14]}`;
    const scored = status === "AUTO_FINALISED" || status === "MANUALLY_FINALISED" || status === "NEEDS_REVIEW";
    const id = `${hackathon.id}-${index + 1}`;
    if (!scored) return { id, team, status, a: null, b: null, final: null };
    const a = mark(38 + bell() * 58);
    const wide = status !== "AUTO_FINALISED" && next() < 0.8;
    const distance = wide ? 5.2 + next() * 7 : bell() * 5;
    const b = mark(a + (next() < 0.55 ? distance : -distance));
    const final = status === "AUTO_FINALISED" ? Math.max(a, b) : status === "MANUALLY_FINALISED" ? mark(Math.max(a, b) - next() * 4) : null;
    return { id, team, status, a, b, final };
  });
}

export function sampleDashboard(hackathon: SampleHackathon, viewer: boolean): DashboardData {
  const projects = sampleProjects(hackathon);
  const next = random(hackathon.seed + 1);
  const counts = { ...hackathon.counts };
  if (viewer) {
    // What the server does for Viewers: held projects look like any other waiting project.
    counts.QUEUED = (counts.QUEUED ?? 0) + (counts.ON_HOLD ?? 0) + (counts.FAILED ?? 0);
    delete counts.ON_HOLD;
    delete counts.FAILED;
  }
  const waiting = projects.filter((p) => p.status === "QUEUED");
  const running = projects.find((p) => p.status === "EVALUATING");
  const points = projects.flatMap((p): ScoredProject[] =>
    p.a === null || p.b === null ? [] : [{ team_name: p.team, judge_a: p.a, judge_b: p.b, gap: gapBetween(p.a, p.b) }]);
  const calls = points.length + 9;
  const shared = {
    total: projects.length,
    statuses: Object.entries(counts).filter(([, count]) => count).map(([status, count]) => ({ status: status as Status, count })),
    provisional: true, published_at: null, rubric_version: 1,
    scores: viewer ? [] : projects.flatMap((p) => (p.final === null ? [] : [p.final])),
  };
  if (viewer) return shared;
  const usage = { mode: "live", calls, failed: 0, output_tokens: calls * 3_000, milliseconds: 21_000 };
  return {
    ...shared,
    points,
    criteria: hackathon.criteria.map(([name, max_marks]) => {
      const share = 0.58 + next() * 0.2;
      const round = (v: number) => Math.round(v * 10) / 10;
      return { name, max_marks, a: round(max_marks * share), b: round(max_marks * (share + next() * 0.08 - 0.02)) };
    }),
    queue: {
      waiting: waiting.length, paused: false, finishes_at: "2026-12-28T16:40:00Z",
      current: running ? { team_name: running.team, kind: "EVALUATE", round: 1, started_at: "2026-12-28T15:58:00Z" } : null,
      next: waiting.slice(0, 4).map((p) => ({ team_name: p.team, kind: "EVALUATE" as const, round: 1, started_at: null })),
    },
    usage: {
      spent_usd: calls * 0.024, max_budget_usd: 6, warning: calls * 0.024 >= 4.8, paused: null,
      judges: [
        { ...usage, judge: "A", model: "openai/gpt-oss-120b", input_tokens: calls * 58_000, cost: calls * 0.008 },
        { ...usage, judge: "B", model: "qwen/qwen3-235b-a22b-2507", input_tokens: calls * 60_500, cost: calls * 0.016 },
      ],
    },
  };
}
