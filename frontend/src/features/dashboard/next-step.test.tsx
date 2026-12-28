import { expect, it } from "vitest";
import { nextStep } from "@/features/dashboard/next-step";

const quiet = { paused: false, waiting: 0, running: 0, failed: 0, undecided_teams: 0, projects: {} };
const closed = { status: "CLOSED", rubric: true, queue: { ...quiet, projects: { AUTO_FINALISED: 3 } }, evaluation: { started_at: "2026-12-28T10:00:00Z", paused: null, plan: { projects: 0 } } } as const;
const open = { ...closed, status: "OPEN", evaluation: { started_at: null, paused: null, plan: { projects: 3 } } } as const;

it.each([
  ["no rubric", { ...open, status: "DRAFT", rubric: false }, "rubric"],
  ["not open yet", { ...open, status: "DRAFT" }, "setup"],
  ["no uploads", { ...open, queue: quiet }, "upload"],
  ["uploads are here", open, "setup"],
  ["two uploads of one team", { ...open, queue: { ...open.queue, undecided_teams: 1 } }, "projects"],
  ["a failed job", { ...closed, queue: { ...closed.queue, failed: 1 } }, "queue"],
  ["not started", { ...closed, evaluation: open.evaluation }, "queue"],
  ["cancelled, and nothing is left to start", { ...closed, evaluation: { ...open.evaluation, plan: { projects: 0 } } }, "publish"],
  ["not started, and all projects are on hold", { ...closed, queue: { ...quiet, projects: { ON_HOLD: 2 } }, evaluation: { ...open.evaluation, plan: { projects: 0 } } }, "plagiarism"],
  ["paused by the budget", { ...closed, evaluation: { ...closed.evaluation, paused: "BUDGET" } }, "queue"],
  ["on hold", { ...closed, queue: { ...quiet, projects: { ON_HOLD: 2, NEEDS_REVIEW: 1 } } }, "plagiarism"],
  ["needs review", { ...closed, queue: { ...quiet, projects: { NEEDS_REVIEW: 1 } } }, "reviews"],
  ["all finished", closed, "publish"],
  ["published", { ...closed, status: "PUBLISHED" }, "projects"],
] as const)("knows the next step: %s", (_, state, page) => { expect(nextStep(state as Parameters<typeof nextStep>[0]).to).toBe(page); });

it("does not talk about copies while the judges finish after a cancel", () => {
  expect(nextStep({ ...closed, queue: { ...quiet, running: 1, projects: { EVALUATING: 1, QUEUED: 2 } }, evaluation: open.evaluation }).text).toContain("until they finish");
});

it("tells the Admin to wait while the judges work", () => {
  expect(nextStep({ ...closed, queue: { ...closed.queue, running: 1, projects: { NEEDS_REVIEW: 1 } } }).text).toContain("nothing to do until they finish");
});
