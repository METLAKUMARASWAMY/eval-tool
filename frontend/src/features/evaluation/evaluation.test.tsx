import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Outlet, RouterProvider, createMemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { packedFiles } from "@/features/evaluation/convert";
import { EvaluationPanel } from "@/features/evaluation/evaluation-panel";
import type { Queue } from "@/features/hackathon/data";
import { RubricPage } from "@/features/rubric/rubric-page";
import { createClient } from "@/root";

describe("packed project", () => {
  it("keeps real line numbers and is not fooled by a heading inside a file", () => {
    const files = packedFiles("Tech stack: Go\n\n=== FILE: a.go (source, 12 lines) ===\n 1 | package main\n 2 | === FILE: b.go (source, 1 lines) ===\n12 |   x := 1 | 2\n\n=== FILE: README.md (doc, 1 lines) ===\n1 | # Hi\n");
    expect(Object.keys(files)).toEqual(["a.go", "README.md"]);
    expect(files["a.go"]).toHaveLength(12);
    expect(files["a.go"]![1]).toBe("=== FILE: b.go (source, 1 lines) ===");
    expect(files["a.go"]![11]).toBe("  x := 1 | 2");
  });
});

const plan = { projects: 3, tokens: 60_000, cost: 0.02, tokens_two_rounds: 120_000, cost_two_rounds: 0.04 };
const waiting = { started_at: null as string | null, paused: null as string | null, paused_detail: null, mode: "fake", judges: [{ judge: "A", model: "one/a" }, { judge: "B", model: "two/b" }], reevaluation_round: true, plan, plan_again: { ...plan, projects: 5 }, spent_tokens: 0, spent_usd: 0, max_budget_usd: null as number | null, limits: [] as unknown[] };
const queue = { blockers: [], projects: { QUEUED: 3 } } as unknown as Queue;
const rubric = { id: "r2", version: 2, status: "ARCHIVED", created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", used: true, total: 100, problems: [], criteria: [{ id: "c1", name: "Idea", max_marks: 100, description: "d", low: "l", medium: "m", high: "h" }] };
let state = waiting;
const sent: [string, string, unknown][] = [];

function open(page: React.ReactNode) {
  const context = { me: { id: "1", name: "A", role: "ADMIN" }, hackathon: { id: "h1", name: "Open Day", status: "CLOSED" } };
  const router = createMemoryRouter([{ element: <Outlet context={context} />, children: [{ path: "/", element: page }] }]);
  render(<QueryClientProvider client={createClient()}><RouterProvider router={router} /></QueryClientProvider>);
}

beforeEach(() => {
  sent.length = 0;
  state = waiting;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (init.method !== "GET") sent.push([init.method!, url, body]);
    if (url.endsWith("/activate") && !body) return new Response(JSON.stringify({ error: { code: "CONFIRM_REEVALUATION", message: "Confirm" } }), { status: 409 });
    return new Response(JSON.stringify(url.endsWith("/rubrics") ? [rubric] : url.endsWith("/evaluation") ? state : rubric));
  }));
});

describe("starting the evaluation", () => {
  it("shows the cost first and sends the confirmed number of projects and the budget", async () => {
    open(<EvaluationPanel queue={queue} />);
    expect(await screen.findByText(/Test mode/)).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Start evaluation" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("60,000 tokens, $0.02")).toBeDefined();
    expect(dialog.getByText("120,000 tokens, $0.04")).toBeDefined();
    expect(sent).toEqual([]);
    await userEvent.type(dialog.getByRole("textbox"), "2,5");
    expect(dialog.getByRole("button", { name: "Start" })).toHaveProperty("disabled", true);
    await userEvent.clear(dialog.getByRole("textbox"));
    await userEvent.type(dialog.getByRole("textbox"), "2.50");
    await userEvent.click(dialog.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(sent).toEqual([["POST", "/api/v1/hackathons/h1/evaluation", { projects: 3, max_budget_usd: 2.5 }]]));
  });
  it("cannot start while something is missing", async () => {
    open(<EvaluationPanel queue={{ ...queue, blockers: ["Submissions are still open."] }} />);
    expect(await screen.findByRole("button", { name: "Start evaluation" })).toHaveProperty("disabled", true);
  });
  it("says why it stopped, and warns at 80% of a token limit", async () => {
    state = { ...waiting, started_at: "2026-12-01T10:00:00Z", paused: "BUDGET", max_budget_usd: 1, limits: [{ judge: "A", window: "day", used: 80, limit: 100 }, { judge: "B", window: "day", used: 79, limit: 100 }] };
    open(<EvaluationPanel queue={queue} />);
    expect((await screen.findByRole("alert")).textContent).toContain("could go over the budget");
    expect(screen.getByText(/Judge A has used 80 of 100/)).toBeDefined();
    expect(screen.queryByText(/Judge B has used/)).toBeNull();
  });
});

it("activating another rubric after marking needs a reason and a second confirmation", async () => {
  open(<RubricPage />);
  await userEvent.click(await screen.findByRole("button", { name: "Activate" }));
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Activate" }));
  const confirm = await screen.findByRole("button", { name: "Activate and evaluate 5 projects again" });
  expect(confirm).toHaveProperty("disabled", true);
  await userEvent.type(screen.getByRole("textbox"), "The mentor asked for another balance.");
  await userEvent.click(confirm);
  await waitFor(() => expect(sent.at(-1)).toEqual(["POST", "/api/v1/hackathons/h1/rubrics/r2/activate", { projects: 5, reason: "The mentor asked for another balance." }]));
});
