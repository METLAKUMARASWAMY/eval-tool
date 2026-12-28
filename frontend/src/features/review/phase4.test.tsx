import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Outlet, RouterProvider, createMemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountsPage } from "@/features/accounts/accounts-page";
import { temporaryPassword } from "@/features/accounts/temporary-password";
import { PlagiarismPage } from "@/features/plagiarism/plagiarism-page";
import { ProjectsPage } from "@/features/projects/projects-page";
import { PublishPage } from "@/features/publish/publish-page";
import { ReportPage } from "@/features/report/report-page";
import { ReviewPage } from "@/features/review/review-page";
import type { Role } from "@/lib/session";
import { createClient } from "@/root";

const answers: Record<string, unknown> = {};
const sent: [string, string, unknown][] = [];
beforeEach(() => {
  sent.length = 0;
  for (const key of Object.keys(answers)) delete answers[key];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("/api/v1", "");
    if (init.method !== "GET") sent.push([init.method!, path, init.body ? JSON.parse(String(init.body)) : null]);
    const answer = answers[`${init.method} ${path}`];
    return answer === undefined ? new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }), { status: 404 }) : new Response(JSON.stringify(answer));
  }));
});

const me = (role: Role) => ({ id: "me", name: "Ann", email: "ann@example.com", role, must_change_password: false });
function open(page: React.ReactNode, { path = "/", at, role = "ADMIN", status = "CLOSED" }: { path?: string; at?: string; role?: Role; status?: string } = {}) {
  const context = { me: me(role), hackathon: { id: "h1", name: "Open Day", status } };
  const router = createMemoryRouter([{ element: <Outlet context={context} />, children: [{ path, element: page }, { path: "*", element: <p>Another page</p> }] }], { initialEntries: [at ?? path] });
  render(<QueryClientProvider client={createClient()}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
}

const criteria = [{ id: "c1", name: "Product", description: "d", max_marks: 60 }, { id: "c2", name: "Idea", description: "d", max_marks: 40 }];
const run = (marks: number[] | null) => ({ model: "m", status: marks ? "OK" : "MODEL_FAILED", problem: marks ? null : "No answer.", total: marks && marks[0]! + marks[1]!, overall_feedback: null, evidence_valid: 0, evidence_total: 0, scores: (marks ?? []).map((score, i) => ({ criterion_id: `c${i + 1}`, score, strengths: [], deductions: [] })) });
const project = { id: "p1", team_name: "River", status: "NEEDS_REVIEW" };
function review(a: number[] | null, b: number[] | null, reviews: unknown[] = []) {
  const base = "GET /hackathons/h1/submissions/p1";
  answers[base] = { ...project, status: reviews.length ? "MANUALLY_FINALISED" : "NEEDS_REVIEW" };
  answers[`${base}/evaluation`] = { test_mode: true, rubric_version: 3, criteria, superseded: [], rounds: [{ round: 1, gap: null, outcome: "REVIEW", reasons: ["MODEL_FAILED"], final_score: null, judges: { A: run(a), B: run(b) } }] };
  answers[`${base}/reviews`] = { blocked: null, reasons: ["MODEL_FAILED"], rubric_version: 3, criteria, reviews };
  answers["POST /hackathons/h1/submissions/p1/reviews"] = {};
  return open(<ReviewPage />, { path: "/h/h1/reviews/:projectId", at: "/h/h1/reviews/p1" });
}
const WHY = "I compared it with the level guide by hand.";

describe("reviewing with real data", () => {
  it("offers only the judge that gave marks, and sends no total", async () => {
    const router = review([40, 30], null);
    const form = within(await screen.findByRole("form", { name: "Final marks" }));
    expect(form.getAllByRole("radio").map((r) => r.parentElement!.textContent)).toEqual(["Judge A", "Empty"]);
    await userEvent.click(form.getByRole("radio", { name: "Judge A" }));
    await userEvent.clear(form.getByLabelText("Product"));
    await userEvent.type(form.getByLabelText("Product"), "55.5");
    await userEvent.type(form.getByLabelText(/Reason for this mark/), "It runs.");
    await userEvent.type(form.getByLabelText("Overall justification"), WHY);
    await userEvent.click(form.getByRole("button", { name: "Submit review" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Submit a final score of 85.5?" })).getByRole("button", { name: "Submit review" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/h/h1/projects/p1/report"));
    expect(sent).toEqual([["POST", "/hackathons/h1/submissions/p1/reviews", { started_from: "A", rubric_version: 3, replaces: 0, justification: WHY, items: [{ criterion_id: "c1", mark: 55.5, reason: "It runs." }, { criterion_id: "c2", mark: 30, reason: "" }] }]]);
  });

  it("changing a review starts from it, names what it replaces and asks for a new justification", async () => {
    review([40, 30], [50, 40], [{ version: 2, reviewer: "Bo", rubric_version: 3, started_from: "B", final_score: 85, justification: WHY, created_at: "2026-12-01T10:00:00Z", superseded_at: null, superseded_why: null, items: [{ criterion_id: "c1", mark: 45, start_mark: 50, reason: "Slow." }, { criterion_id: "c2", mark: 40, start_mark: 40, reason: null }] }]);
    const form = within(await screen.findByRole("form", { name: "Final marks" }));
    expect(screen.getByText(/Bo gave a final score of 85.0/)).toBeDefined();
    expect(form.getByLabelText("Reason for this mark: Product")).toHaveProperty("value", "Slow.");
    expect(form.getByLabelText("Overall justification")).toHaveProperty("value", "");
    await userEvent.type(form.getByLabelText("Overall justification"), WHY);
    await userEvent.click(form.getByRole("button", { name: "Submit review" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit review" }));
    await waitFor(() => expect(sent[0]![2]).toMatchObject({ started_from: "B", replaces: 2 }));
  });

  it("says why a project cannot be reviewed", async () => {
    answers["GET /hackathons/h1/submissions/p1"] = project;
    answers["GET /hackathons/h1/submissions/p1/evaluation"] = { rounds: [] };
    answers["GET /hackathons/h1/submissions/p1/reviews"] = { blocked: "Submissions are not closed yet.", reasons: [], criteria: [], reviews: [] };
    open(<ReviewPage />, { path: "/h/h1/reviews/:projectId", at: "/h/h1/reviews/p1" });
    expect(await screen.findByText("Submissions are not closed yet.")).toBeDefined();
    expect(screen.queryByRole("form")).toBeNull();
  });
});

describe("report page", () => {
  const block = { title: "Review report: River", blocks: [{ type: "heading", text: "Marks" }, { type: "table", columns: ["Criterion", "Max.", "Reason"], text_last: true, rows: [["<b>Idea</b>", "40.0", "Good"]], total: ["Total", "100.0", ""] }] };
  it.each([["ADMIN", 1], ["REVIEWER", 0]] as const)("a %s sees the team version choice %i times", async (role, times) => {
    answers["GET /hackathons/h1/submissions/p1/report"] = block;
    answers["GET /hackathons/h1/submissions/p1/reviews"] = { reviews: [] };
    open(<ReportPage />, { path: "/h/h1/projects/:projectId/report", at: "/h/h1/projects/p1/report", role });
    expect(await screen.findByRole("heading", { name: "Review report: River" })).toBeDefined();
    expect(screen.queryAllByRole("radio", { name: "Team version" })).toHaveLength(times);
    // Text of a project is never read as HTML.
    expect(screen.getByRole("rowheader", { name: "<b>Idea</b>" })).toBeDefined();
  });
});

describe("publishing", () => {
  const state = { published_at: null, blockers: [] as string[], projects: 3, disqualified: 1, test_mode: false };
  it("is not possible while something blocks it", async () => {
    answers["GET /hackathons/h1/publish"] = { ...state, blockers: ["1 project is on hold.", "2 projects need a review by a person."] };
    open(<PublishPage />);
    expect(await screen.findByText("1 project is on hold.")).toBeDefined();
    expect(screen.getByRole("link", { name: "Open Review queue" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Publish results" })).toHaveProperty("disabled", true);
  });
  it("asks first and sends the number of projects that was shown", async () => {
    answers["GET /hackathons/h1/publish"] = state;
    answers["POST /hackathons/h1/publish"] = state;
    open(<PublishPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Publish results" }));
    expect(sent).toEqual([]);
    const dialog = within(screen.getByRole("dialog", { name: "Publish the results of 3 projects?" }));
    expect(dialog.getByText(/cannot be undone/)).toBeDefined();
    await userEvent.click(dialog.getByRole("button", { name: "Publish results" }));
    await waitFor(() => expect(sent).toEqual([["POST", "/hackathons/h1/publish", { projects: 3 }]]));
  });
});

it.each([["CLOSED", 0], ["PUBLISHED", 1]] as const)("a Viewer in a %s hackathon sees %i score columns", async (status, count) => {
  answers["GET /hackathons/h1/submissions?page=1"] = { items: [{ ...project, status: "PUBLISHED", uploaded_at: "2026-12-01T10:00:00Z", score: count ? 71.5 : null }], total: 1, page: 1, page_size: 25 };
  open(<ProjectsPage />, { role: "VIEWER", status });
  expect(await screen.findByText("River")).toBeDefined();
  expect(screen.queryAllByRole("columnheader", { name: "Score" })).toHaveLength(count);
  expect(screen.queryAllByRole("link", { name: "River" })).toHaveLength(0);
});

it("similar pairs are shown apart from the matches, without a decision", async () => {
  const side = (id: string, team_name: string) => ({ id, team_name, status: "QUEUED" });
  answers["GET /hackathons/h1/plagiarism"] = { last_check: { finished_at: "2026-12-01T10:00:00Z", threshold: 50, projects: 2, pairs: 1, new_matches: 0 }, matches: [], similar: [{ id: "s1", similarity: 41.7, a: side("1", "Ant"), b: side("2", "Bee") }], similar_from: 40 };
  open(<PlagiarismPage />);
  const list = within(await screen.findByRole("region", { name: "Similar, worth a look" }));
  expect(list.getByText("41.7% similar")).toBeDefined();
  expect(list.getByText(/They are not on hold/)).toBeDefined();
  expect(list.getByRole("link", { name: "Compare: Ant and Bee" })).toBeDefined();
  expect(screen.queryByText("Compare and decide")).toBeNull();
});

describe("accounts", () => {
  const list = { items: [{ ...me("ADMIN"), is_active: true, created_at: "", hackathons: [] }, { id: "u2", name: "Bo", email: "bo@example.com", role: "REVIEWER", is_active: true, must_change_password: false, created_at: "", hackathons: [{ id: "h1", name: "Open Day" }] }], total: 2, page: 1, page_size: 25 };
  beforeEach(() => {
    answers["GET /users?page=1&search="] = list;
    answers["GET /hackathons?page_size=100"] = { items: [{ id: "h1", name: "Open Day" }, { id: "h2", name: "Autumn" }], total: 2 };
  });
  it("creates a Reviewer for one hackathon and shows the password once", async () => {
    answers["POST /users"] = { id: "u3", name: "Cy", email: "cy@example.com" };
    answers["PUT /hackathons/h2/members/u3"] = {};
    open(<AccountsPage me={me("ADMIN")} />);
    await userEvent.click(await screen.findByRole("button", { name: "New account" }));
    const dialog = within(screen.getByRole("dialog"));
    await userEvent.type(dialog.getByLabelText("Name"), "Cy");
    await userEvent.type(dialog.getByLabelText("Email"), "cy@example.com");
    await userEvent.click(await dialog.findByRole("checkbox", { name: "Autumn" }));
    await userEvent.click(dialog.getByRole("button", { name: "Create account" }));
    const password = (await dialog.findByTestId("temporary-password")).textContent;
    expect(sent.map(([method, path]) => `${method} ${path}`)).toEqual(["POST /users", "PUT /hackathons/h2/members/u3"]);
    expect(sent[0]![2]).toEqual({ name: "Cy", email: "cy@example.com", role: "REVIEWER", temporary_password: password });
    await userEvent.click(dialog.getByRole("button", { name: "Done" }));
    expect(screen.queryByText(password!)).toBeNull();
  });
  it("sends only what changed, and never offers to lock yourself out", async () => {
    answers["DELETE /hackathons/h1/members/u2"] = {};
    open(<AccountsPage me={me("ADMIN")} />);
    await userEvent.click(await screen.findByRole("button", { name: "Change Bo" }));
    await userEvent.click(await screen.findByRole("checkbox", { name: "Open Day" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([["DELETE", "/hackathons/h1/members/u2", null]]);
    await userEvent.click(screen.getByRole("button", { name: "Change Ann" }));
    expect(screen.getByLabelText("Role")).toHaveProperty("disabled", true);
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset password" })).toBeNull();
  });
  it("makes long passwords that differ", () => {
    const made = new Set(Array.from({ length: 200 }, temporaryPassword));
    expect(made.size).toBe(200);
    for (const password of made) expect(password.length).toBeGreaterThanOrEqual(16);
  });
});
