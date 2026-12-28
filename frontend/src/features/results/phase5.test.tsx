import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Outlet, RouterProvider, createMemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuditPage } from "@/features/audit/audit-page";
import { CalibrationPage } from "@/features/calibration/calibration-page";
import DashboardPage from "@/features/dashboard/dashboard-page";
import { gapBins, query, scoreBins } from "@/features/results/filters";
import { ResultsPage } from "@/features/results/results-page";
import type { Role } from "@/lib/session";
import { createClient } from "@/root";

const answers: Record<string, unknown> = {};
const asked: string[] = [];
const sent: [string, string, unknown][] = [];
beforeEach(() => {
  asked.length = sent.length = 0;
  localStorage.clear();
  for (const key of Object.keys(answers)) delete answers[key];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("/api/v1", "");
    if (init.method === "GET") asked.push(path); else sent.push([init.method!, path, init.body ? JSON.parse(String(init.body)) : null]);
    const key = Object.keys(answers).filter((k) => `${init.method} ${path}`.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    return key ? new Response(JSON.stringify(answers[key])) : new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }), { status: 404 });
  }));
});

function open(page: React.ReactNode, role: Role = "ADMIN", at = "/h/h1/page") {
  const context = { me: { id: "me", name: "Ann", email: "a@example.com", role, must_change_password: false }, hackathon: { id: "h1", name: "Open Day", status: "CLOSED" } };
  const router = createMemoryRouter([{ element: <Outlet context={context} />, children: [{ path: "/h/h1/page", element: page }, { path: "*", element: <p>Other</p> }] }], { initialEntries: [at] });
  render(<QueryClientProvider client={createClient()}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
}

describe("chart groups and their links", () => {
  const scores = [100, 95, 94.9, 90, 72.4, 70, 69.9, 0.1, 0];
  it("puts every score in exactly one group, and the link selects the same scores", () => {
    const bins = scoreBins(scores);
    expect(bins.reduce((n, b) => n + b.count, 0)).toBe(scores.length);
    for (const b of bins) expect(scores.filter((s) => s >= Number(b.filters.score_min) && s <= Number(b.filters.score_max))).toHaveLength(b.count);
  });
  it("keeps a gap of exactly 5.0 inside the limit", () => {
    const gaps = Array.from({ length: 121 }, (_, i) => i / 10);
    const bins = gapBins(gaps);
    expect(bins.reduce((n, b) => n + b.count, 0)).toBe(gaps.length);
    for (const b of bins) expect(gaps.filter((g) => g >= Number(b.filters.gap_min) && g <= Number(b.filters.gap_max))).toHaveLength(b.count);
    expect(bins[4]).toMatchObject({ range: "Gap of 4.1 to 5.0", count: 10 });
  });
  it("never adds empty filters to an address", () => {
    expect(query({ status: "FAILED", search: "", sort: undefined })).toBe("status=FAILED");
  });
});

const publicPart = { total: 3, statuses: [{ status: "QUEUED", count: 2 }, { status: "NEEDS_REVIEW", count: 1 }], provisional: true, published_at: null, rubric_version: 2, scores: [] };
describe("dashboard", () => {
  it("shows zeros and says so when there is nothing yet", async () => {
    answers["GET /hackathons/h1/dashboard"] = { ...publicPart, total: 0, statuses: [], test_mode: false, points: [], criteria: [], next_review: null, queue: { waiting: 0, paused: false, current: null, next: [], finishes_at: null }, usage: { spent_usd: 0, max_budget_usd: null, warning: false, paused: null, judges: [] } };
    open(<DashboardPage />);
    expect(await screen.findByText("No projects were uploaded yet.")).toBeDefined();
    expect(screen.getByText("No project has a final score yet.")).toBeDefined();
    expect(screen.getAllByText("No project was marked by both judges yet.")).toHaveLength(3);
    expect(screen.getByRole("link", { name: /^0 ?Needs review/ })).toBeDefined();
  });
  it("shows a Viewer no judges, holds, failures, queue or cost", async () => {
    answers["GET /hackathons/h1/dashboard"] = publicPart;
    open(<DashboardPage />, "VIEWER");
    expect(await screen.findByText("Scores and the leaderboard appear here after the results are published.")).toBeDefined();
    for (const word of [/judge/i, /on hold/i, /failed/i, /live queue/i, /cost/i]) expect(screen.queryAllByText(word)).toHaveLength(0);
    expect(screen.getByRole("link", { name: /Queued/ }).getAttribute("href")).toContain("results?status=QUEUED");
  });
  it.each([[true, null, "80% or more of the budget is used."], [true, "BUDGET", "Stopped, because the next project could go over the budget."]])("warns about the budget (%s, %s)", async (warning, paused, text) => {
    answers["GET /hackathons/h1/dashboard"] = { ...publicPart, points: [], criteria: [], queue: { waiting: 0, paused: false, current: null, next: [], finishes_at: null }, usage: { spent_usd: 4, max_budget_usd: 5, warning, paused, judges: [] } };
    open(<DashboardPage />);
    expect(await screen.findByText(text, { exact: false })).toBeDefined();
    expect(screen.getByRole("meter").getAttribute("aria-valuenow")).toBe("80");
  });
});

const row = { id: "p1", team_name: "=River", status: "AUTO_FINALISED", uploaded_at: "2026-12-01T10:00:00Z", score: 85, rank: 1 };
const staff = { judge_a: 82, judge_b: 85, gap: 3, round: 1, by_person: false, reasons: [] };
const list = { total: 1, page: 1, page_size: 25, provisional: true, rubric_version: 1, items: [{ ...row, ...staff }], test_mode: true };
describe("results", () => {
  it("marks scores as provisional and as test mode", async () => {
    answers["GET /hackathons/h1/results"] = list;
    open(<ResultsPage />);
    expect(await screen.findByText("Provisional")).toBeDefined();
    expect(screen.getByText(/can never be published/)).toBeDefined();
  });
  it("sends filters and sorting to the server and keeps them in the address", async () => {
    answers["GET /hackathons/h1/results"] = list;
    const router = open(<ResultsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Final score" }));
    await waitFor(() => expect(asked.at(-1)).toContain("sort=score&descending=true"));
    expect(screen.getByRole("columnheader", { name: "Final score" }).getAttribute("aria-sort")).toBe("descending");
    await userEvent.click(screen.getByRole("radio", { name: "Leaderboard" }));
    await waitFor(() => expect(router.state.location.search).toBe("?has=score&sort=rank"));
    expect(screen.getByRole("heading", { name: "Leaderboard" })).toBeDefined();
  });
  it("names a filter that came from a chart, and can remove it", async () => {
    answers["GET /hackathons/h1/results"] = list;
    const router = open(<ResultsPage />, "ADMIN", "/h/h1/page?score_min=85&score_max=89.9&status=PUBLISHED");
    expect(await screen.findByText("Final score 85 to 89.9")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(router.state.location.search).toBe("?status=PUBLISHED");
  });
  it("remembers hidden columns", async () => {
    answers["GET /hackathons/h1/results"] = list;
    open(<ResultsPage />);
    await screen.findByRole("columnheader", { name: "Gap" });
    await userEvent.click(screen.getByRole("button", { name: "Columns" }));
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Gap" }));
    expect(screen.queryByRole("columnheader", { name: "Gap" })).toBeNull();
    expect(localStorage.getItem("results-hidden")).toBe('["gap"]');
  });
  it("has no judge columns, links or hidden statuses for a Viewer", async () => {
    answers["GET /hackathons/h1/results"] = { ...list, items: [{ ...row, score: null, rank: null }], test_mode: undefined };
    open(<ResultsPage />, "VIEWER");
    expect(await screen.findByText("=River")).toBeDefined();
    expect(screen.queryAllByRole("columnheader", { name: /Judge|Gap|Decided/ })).toHaveLength(0);
    expect(screen.queryByRole("link", { name: "=River" })).toBeNull();
    expect(screen.queryByRole("option", { name: "On hold" })).toBeNull();
  });
});

describe("audit log", () => {
  beforeEach(() => {
    answers["GET /hackathons"] = { items: [], total: 0 };
    answers["GET /audit?"] = { items: [{ id: 7, at: "2026-12-01T10:00:00Z", actor_id: "1", actor_name: "Ann", action: "ROLE_CHANGED", entity: "user", entity_id: "2", hackathon_name: null, before: { role: "VIEWER" }, after: { role: "ADMIN" }, reason: null }], total: 1, page: 1, page_size: 50 };
  });
  it("shows a complete log as good, with a code to save", async () => {
    answers["GET /audit/verify"] = { intact: true, entries: 7, problems: [], last_hash: "a".repeat(64), note_matches: null };
    open(<AuditPage />);
    expect(await screen.findByText("Changed a role", { selector: "span" })).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Check the log" }));
    expect(await screen.findByText(/7 entries checked/)).toBeDefined();
    expect(screen.getByTestId("audit-code").textContent).toBe("a".repeat(64));
  });
  it("says clearly which entries were changed or deleted", async () => {
    answers["GET /audit/verify"] = { intact: false, entries: 5, problems: [{ kind: "CHANGED", entry_id: 3 }, { kind: "GAP", entry_id: 5 }, { kind: "END", entry_id: 6 }], last_hash: "a".repeat(64), note_matches: null };
    open(<AuditPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Check the log" }));
    const alert = within(await screen.findByRole("alert"));
    expect(alert.getAllByRole("listitem").map((l) => l.textContent)).toEqual(["Entry 3 was changed after it was written.", "Something directly before entry 5 was deleted or replaced.", "Entries after 6, the newest ones, were deleted or replaced."]);
    expect(screen.queryByTestId("audit-code")).toBeNull();
  });
});

describe("calibration", () => {
  const metrics = { compared: 30, mean_error: 6.2, error_met: false, within_5: 60, within_met: false, signed_error: 5.9, spearman: 0.75, spearman_met: true };
  const run = { number: 1, state: "DONE", mode: "fake", label: "Test mode, not real accuracy", judge_a: "o/a", judge_b: "q/b", rubric_version: 1, projects: 10, repeat: 3, done: 30, started_at: "2026-12-01T10:00:00Z", finished_at: "2026-12-01T11:00:00Z" };
  const base = { samples: [{ id: "s1", team_name: "Past", human_score: null }], blockers: [], min_projects: 10, repeats: 3, plan: { projects: 10, tokens: 1, cost: 1, tokens_two_rounds: 2, cost_two_rounds: 2 }, spent_usd: 0, max_budget_usd: null, runs: [run], run, report: { app: metrics, judge_a: metrics, judge_b: { ...metrics, spearman: null, spearman_met: null }, results: 30, without_score: 4, projects: [] } };
  it("shows missed targets, missing scores and the test label", async () => {
    answers["GET /hackathons/h1/calibration"] = base;
    open(<CalibrationPage />);
    expect((await screen.findAllByText(/Test mode, not real accuracy/)).length).toBeGreaterThan(1);
    expect(screen.getAllByText("Target missed")).toHaveLength(6);
    expect(screen.getAllByText("Target met")).toHaveLength(2);
    expect(screen.getByText("Not enough data")).toBeDefined();
    expect(screen.getByText(/4 of 30 results have no automatic score/)).toBeDefined();
  });
  it("shows no numbers while a run is going on, and locks the human scores", async () => {
    answers["GET /hackathons/h1/calibration"] = { ...base, runs: [{ ...run, state: "RUNNING", repeat: 2, done: 14 }], run: { ...run, state: "RUNNING" }, report: null };
    open(<CalibrationPage />);
    expect(await screen.findByText("Repeat 2 of 3. 14 of 30 results")).toBeDefined();
    expect(screen.queryByText("Target met")).toBeNull();
    expect(screen.getByLabelText("Past")).toHaveProperty("disabled", true);
  });
  it("accepts only marks from 0 to 100 with one decimal place", async () => {
    answers["GET /hackathons/h1/calibration"] = { ...base, runs: [], run: null, report: null };
    answers["PUT /hackathons/h1/calibration/scores"] = base;
    open(<CalibrationPage />);
    const input = await screen.findByLabelText("Past");
    for (const wrong of ["101", "70.55", "abc"]) {
      await userEvent.clear(input);
      await userEvent.type(input, wrong);
      expect(screen.getByRole("button", { name: "Save scores" })).toHaveProperty("disabled", true);
    }
    await userEvent.clear(input);
    await userEvent.type(input, "70.5");
    await userEvent.click(screen.getByRole("button", { name: "Save scores" }));
    await waitFor(() => expect(sent).toEqual([["PUT", "/hackathons/h1/calibration/scores", { scores: [{ submission_id: "s1", human_score: 70.5 }] }]]));
  });
});
