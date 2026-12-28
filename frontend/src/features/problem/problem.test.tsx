import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Outlet, RouterProvider, createMemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreateForm } from "@/features/home/create-form";
import { ProblemPage } from "@/features/problem/problem-page";
import { ProblemPanel } from "@/features/problem/problem-panel";
import { type ProblemFile, compose, joinTexts, problemWith } from "@/features/problem/types";
import type { Role } from "@/lib/session";
import { createClient } from "@/root";

const upload = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), uploadFile: upload }));

const part = (id: string, name: string, text: string | null, more = {}) => ({ id, name, kind: "TXT" as const, size_bytes: 10, state: text === null ? ("FAILED" as const) : ("READY" as const), problem: null, notes: [], text, ...more });
const file = (id: string, name: string, text: string | null, more = {}): ProblemFile => ({ ...part(id, name, text), parts: [], skipped: [], skipped_total: 0, code: [], code_total: 0, ...more });
const answers: Record<string, unknown> = {};
const sent: [string, string, unknown][] = [];
let known: Record<string, ProblemFile> = {};
let check: unknown;

beforeEach(() => {
  sent.length = 0;
  known = {};
  check = { tokens: 12, limit: 8000, plan: null };
  for (const key of Object.keys(answers)) delete answers[key];
  upload.mockReset().mockImplementation(async (_m: string, _p: string, f: File) => ({ id: f.name }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("/api/v1", "");
    if (path === "/problem-check") return new Response(JSON.stringify(check));
    if (path.startsWith("/problem-files?")) return new Response(JSON.stringify([...new URL(url, "http://x").searchParams.getAll("id")].map((id) => known[id])));
    if (init.method !== "GET") sent.push([init.method!, path, init.body ? JSON.parse(String(init.body)) : null]);
    const answer = answers[`${init.method} ${path}`];
    return answer ? new Response(JSON.stringify(answer)) : new Response(JSON.stringify({ error: { code: "X", message: "Not found" } }), { status: 404 });
  }));
});

function open(page: React.ReactNode, role: Role = "ADMIN", status = "CLOSED") {
  const context = { me: { id: "me", name: "Ann", email: "a@example.com", role, must_change_password: false }, hackathon: { id: "h1", name: "Open Day", status } };
  const router = createMemoryRouter([{ element: <Outlet context={context} />, children: [{ path: "/h/h1/page", element: page }, { path: "*", element: <p>Other</p> }] }], { initialEntries: ["/h/h1/page"] });
  render(<QueryClientProvider client={createClient()}><RouterProvider router={router} /></QueryClientProvider>);
}
const box = () => screen.getByLabelText("Problem statement") as HTMLTextAreaElement;
const drop = (...names: string[]) => fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: names.map((n) => new File(["x"], n)) } });
const insert = (n: string) => userEvent.click(screen.getByRole("button", { name: `Put the text of ${n} into the box` }));

describe("texts", () => {
  it("puts each text under its file name and joins without losing anything", () => {
    expect(compose([part("1", "a/b/Task.pdf", "One"), part("2", "Rules.txt", "Two")])).toBe("# Task.pdf\n\nOne\n\n# Rules.txt\n\nTwo");
    expect(joinTexts("Old \n", "New")).toBe("Old\n\nNew");
    expect(joinTexts(" \n", "New")).toBe("New");
  });
  it("allows saving only a confirmed text that is not empty and not too long", () => {
    const ok = { text: "x", files: [], starterFrom: null, confirmed: true };
    expect(problemWith(ok, { tokens: 8000, limit: 8000, plan: null })).toBe("");
    expect(problemWith({ ...ok, text: " \n" })).toContain("Type the problem statement");
    expect(problemWith(ok, { tokens: 8001, limit: 8000, plan: null })).toContain("8,001 of 8,000");
    expect(problemWith({ ...ok, confirmed: false })).toContain("confirm");
  });
});

describe("new hackathon", () => {
  it("reads files, orders them and sends the text with its files", async () => {
    known = { "a.txt": file("a.txt", "a.txt", "First"), "b.pdf": file("b.pdf", "b.pdf", "Second", { notes: ["Page 2 has no readable text."] }) };
    answers["POST /hackathons"] = { id: "h9" };
    open(<CreateForm />);
    await userEvent.type(screen.getByLabelText("Name"), "City Day");
    drop("a.txt", "b.pdf");
    expect(await screen.findByText("Page 2 has no readable text.")).toBeDefined();
    await userEvent.click(await screen.findByRole("button", { name: "Move b.pdf up" }));
    await insert("2 files");
    expect(box().value).toBe("# b.pdf\n\nSecond\n\n# a.txt\n\nFirst");
    await userEvent.click(screen.getByRole("button", { name: "Create hackathon" }));
    expect(screen.getByText("Read the text and confirm it.")).toBeDefined();
    await userEvent.click(screen.getByRole("checkbox", { name: /I have read this text/ }));
    await userEvent.type(box(), "!");
    // A change after the confirmation needs a new one.
    await userEvent.click(screen.getByRole("button", { name: "Create hackathon" }));
    expect(sent).toEqual([]);
    await userEvent.click(screen.getByRole("checkbox", { name: /I have read this text/ }));
    await userEvent.click(screen.getByRole("button", { name: "Create hackathon" }));
    await waitFor(() => expect(sent).toEqual([["POST", "/hackathons", { name: "City Day", problem_statement: "# b.pdf\n\nSecond\n\n# a.txt\n\nFirst!", files: ["b.pdf", "a.txt"], starter_from: null, confirmed: true, is_calibration: false }]]));
  });

  it.each([["Add below", "Typed\n\n# a.txt\n\nFirst"], ["Replace the text", "# a.txt\n\nFirst"], ["Cancel", "Typed"]])("asks when the box has text: %s", async (button, result) => {
    known = { "a.txt": file("a.txt", "a.txt", "First") };
    open(<CreateForm />);
    await userEvent.type(box(), "Typed");
    drop("a.txt");
    await screen.findByText("Text read");
    await insert("1 file");
    await userEvent.click(within(screen.getByRole("dialog", { name: "The box already has text" })).getByRole("button", { name: button }));
    expect(box().value).toBe(result);
  });

  it("shows what a ZIP holds, what is skipped, and offers starter code", async () => {
    known = { "t.zip": file("t.zip", "t.zip", null, { state: "READY", kind: "ZIP", parts: [part("p1", "docs/Task.txt", "Task"), part("p2", "docs/old.txt", "Old"), part("p3", "docs/scan.pdf", null, { problem: "This PDF has no readable text." })], skipped: [{ path: "logo.png", reason: "Pictures and media are not used" }], skipped_total: 1, code: ["starter/app.py"], code_total: 1 }) };
    open(<CreateForm />);
    drop("t.zip");
    expect(await screen.findByText("3 documents found")).toBeDefined();
    expect(screen.getByText("Pictures and media are not used")).toBeDefined();
    expect(screen.getByRole("checkbox", { name: /scan.pdf/ })).toHaveProperty("disabled", true);
    await userEvent.click(screen.getByRole("checkbox", { name: /old.txt/ }));
    await insert("1 file");
    expect(box().value).toBe("# Task.txt\n\nTask");
    const starter = screen.getByRole("checkbox", { name: /Use as starter code/ });
    expect(starter).toHaveProperty("checked", false);
    await userEvent.click(starter);
    expect(screen.getByRole("checkbox", { name: /Use as starter code/ })).toHaveProperty("checked", true);
  });

  it("goes on after a bad file, and offers to try again or remove it", async () => {
    known = { "scan.pdf": file("scan.pdf", "scan.pdf", null, { state: "FAILED", problem: "This PDF has no readable text. Type or paste the text instead." }), "a.txt": file("a.txt", "a.txt", "First") };
    upload.mockImplementationOnce(async () => { throw new Error("The upload was interrupted."); });
    open(<CreateForm />);
    drop("a.txt", "scan.pdf", "run.exe");
    expect(await screen.findByText("The upload was interrupted.")).toBeDefined();
    expect(await screen.findByText(/Type or paste the text instead/)).toBeDefined();
    expect(screen.getByText("Use a PDF, DOCX, TXT, MD, CSV or ZIP file.")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Try again: a.txt" }));
    expect(await screen.findByText("Text read")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Remove scan.pdf" }));
    expect(screen.queryByText(/Type or paste the text instead/)).toBeNull();
    expect(sent).toEqual([["DELETE", "/problem-files/scan.pdf", null]]);
  });

  it("warns about a text that is too long and never cuts it", async () => {
    check = { tokens: 9000, limit: 8000, plan: null };
    open(<CreateForm />);
    await userEvent.type(box(), "A long text");
    expect(await screen.findByText(/9,000 of 8,000 tokens. The text is too long/)).toBeDefined();
    expect(box().value).toBe("A long text");
  });
});

const saved = { version: 1, text: "Old text", saved_at: "2026-12-01T10:00:00Z", files: [], tokens: 3, limit: 8000, versions: [] };
describe("changing it later", () => {
  it("after the start, shows projects and cost and needs a reason", async () => {
    answers["GET /hackathons/h1/problem"] = saved;
    answers["PUT /hackathons/h1/problem"] = { ...saved, version: 2, text: "Old text!" };
    check = { tokens: 4, limit: 8000, plan: { projects: 7, tokens: 1000, cost: 0.5, tokens_two_rounds: 2000, cost_two_rounds: 1 } };
    open(<ProblemPanel />);
    await userEvent.type(await screen.findByRole("textbox", { name: "Problem statement" }), "!");
    await userEvent.click(screen.getByRole("checkbox", { name: /I have read this text/ }));
    expect(await screen.findByText(/it becomes version 2, and 7 projects are evaluated again/, {}, { timeout: 4000 })).toBeDefined();
    const save = screen.getByRole("button", { name: "Save problem statement" });
    await waitFor(() => expect(save).toHaveProperty("disabled", false));
    await userEvent.click(save);
    const dialog = within(screen.getByRole("dialog", { name: "Evaluate all projects again?" }));
    expect(dialog.getByText("2,000 tokens, $1.00")).toBeDefined();
    const go = dialog.getByRole("button", { name: "Save and evaluate 7 projects again" });
    expect(go).toHaveProperty("disabled", true);
    await userEvent.type(dialog.getByRole("textbox"), "The organisers corrected a mistake.");
    await userEvent.click(go);
    await waitFor(() => expect(sent[0]).toEqual(["PUT", "/hackathons/h1/problem", { text: "Old text!", files: [], starter_from: null, confirmed: true, projects: 7, reason: "The organisers corrected a mistake." }]));
  });
  it("is read-only after publishing", async () => {
    answers["GET /hackathons/h1/problem"] = saved;
    open(<ProblemPanel />, "ADMIN", "PUBLISHED");
    expect(await screen.findByText(/cannot change/)).toBeDefined();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("the page for members", () => {
  const page = { ...saved, text: "<img src=x onerror=alert(1)> **Text**", files: [{ id: "f1", name: "Task.pdf", kind: "PDF", size_bytes: 2048, notes: [] }] };
  it.each([["VIEWER", 0], ["REVIEWER", 1]] as const)("a %s sees the starter code %i times, and text stays text", async (role, times) => {
    answers["GET /hackathons/h1/problem"] = page;
    answers["GET /hackathons/h1/problem/files/f1"] = { text: "<script>bad()</script>", notes: [] };
    answers["GET /hackathons/h1/starter"] = { file_name: "code.zip", state: "READY", problem: null, text: "x = 1" };
    open(<ProblemPage />, role);
    expect(await screen.findByText("<img src=x onerror=alert(1)> **Text**")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Preview Task.pdf" }));
    expect(await screen.findByText("<script>bad()</script>")).toBeDefined();
    expect(document.querySelector("img, script")).toBeNull();
    await waitFor(() => expect(screen.queryAllByRole("region", { name: "Starter code" })).toHaveLength(times));
    expect(screen.queryByRole("link", { name: "Change" })).toBeNull();
  });
});
