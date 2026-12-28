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
const tab = (name: "Preview" | "Edit text") => userEvent.click(screen.getByRole("radio", { name }));
const shown = (name: "Preview" | "Edit text") => (screen.getByRole("radio", { name }) as HTMLInputElement).checked;
/** The text for the judges, from the "Edit text" tab. */
const box = async () => { if (!shown("Edit text")) await tab("Edit text"); return screen.getByRole("textbox", { name: "Problem statement" }) as HTMLTextAreaElement; };
const drop = (...names: string[]) => fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: names.map((n) => new File(["x"], n)) } });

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

const csv = (id: string, rows: number) => {
  const of = (n: number) => `CSV data: 30 rows and 2 columns. ${n ? `Showing the first ${n} rows.` : "No rows are shown."}\n\n| Column | Type | Empty values | Example |\n| --- | --- | --- | --- |\n| id | whole number | 0 | 1 |\n| note | text | 1 | Hi |${n ? `\n\n| id | note |\n| --- | --- |\n${Array.from({ length: n }, (_, i) => `| ${i + 1} | ${i ? "Hi" : ""} |`).join("\n")}` : ""}`;
  return file(id, id, of(rows), { kind: "CSV", rows: { 0: of(0), 5: of(5), 20: of(20) }, row_count: 30 });
};

describe("the box fills itself", () => {
  it("adds the text by itself, opens the Preview and says so", async () => {
    known = { "a.txt": file("a.txt", "a.txt", "First"), "b.pdf": file("b.pdf", "b.pdf", "Second") };
    open(<CreateForm />);
    expect(shown("Edit text")).toBe(true);
    drop("a.txt", "b.pdf");
    expect(await screen.findByText("Text added from 2 files. Please check it.")).toBeDefined();
    expect(shown("Preview")).toBe(true);
    expect(within(screen.getByRole("group", { name: "Preview" })).getByRole("heading", { name: "a.txt" })).toBeDefined();
    expect((await box()).value).toBe("# a.txt\n\nFirst\n\n# b.pdf\n\nSecond");
  });

  it("follows ticks and order as long as nobody edited the text", async () => {
    known = { "a.txt": file("a.txt", "a.txt", "First"), "b.pdf": file("b.pdf", "b.pdf", "Second") };
    open(<CreateForm />);
    drop("a.txt", "b.pdf");
    await userEvent.click(await screen.findByRole("button", { name: "Move b.pdf up" }));
    expect((await box()).value).toBe("# b.pdf\n\nSecond\n\n# a.txt\n\nFirst");
    await userEvent.click(screen.getByRole("checkbox", { name: /b.pdf/ }));
    expect((await box()).value).toBe("# a.txt\n\nFirst");
    await userEvent.click(screen.getByRole("checkbox", { name: /a.txt/ }));
    expect((await box()).value).toBe("");
    await userEvent.click(screen.getByRole("checkbox", { name: /a.txt/ }));
    expect((await box()).value).toBe("# a.txt\n\nFirst");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([["Add below", "Typed\n\n# a.txt\n\nFirst"], ["Replace the text", "# a.txt\n\nFirst"], ["Keep my text", "Typed"]])("never overwrites typed text, but asks: %s", async (button, result) => {
    known = { "a.txt": file("a.txt", "a.txt", "First") };
    open(<CreateForm />);
    await userEvent.type(await box(), "Typed");
    drop("a.txt");
    const question = within(await screen.findByRole("alert"));
    expect((await box()).value).toBe("Typed");
    await userEvent.click(question.getByRole("button", { name: button }));
    expect((await box()).value).toBe(result);
    expect(screen.queryByText("The box already has your own text.")).toBeNull();
  });

  it("asks again when the ticks change after an edit", async () => {
    known = { "a.txt": file("a.txt", "a.txt", "First"), "b.txt": file("b.txt", "b.txt", "Second") };
    open(<CreateForm />);
    drop("a.txt", "b.txt");
    await screen.findByText(/Text added from 2 files/);
    await userEvent.type(await box(), " and mine");
    expect(screen.queryByText("The box already has your own text.")).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: /b.txt/ }));
    expect(screen.getByText("The box already has your own text.")).toBeDefined();
    expect((await box()).value).toMatch(/and mine$/);
  });

  it("sends the text with its files, and only after it is confirmed", async () => {
    known = { "a.txt": file("a.txt", "a.txt", "First") };
    answers["POST /hackathons"] = { id: "h9" };
    open(<CreateForm />);
    await userEvent.type(screen.getByLabelText("Name"), "City Day");
    drop("a.txt");
    await screen.findByText(/Text added from 1 file/);
    const create = screen.getByRole("button", { name: "Create hackathon" });
    await userEvent.click(create);
    expect(screen.getByText("Read the text and confirm it.")).toBeDefined();
    const confirm = screen.getByRole("checkbox", { name: /I have read this text/ });
    await userEvent.click(confirm);
    await userEvent.type(await box(), "!");
    // A change after the confirmation needs a new one.
    await userEvent.click(create);
    expect(sent).toEqual([]);
    await userEvent.click(confirm);
    await userEvent.click(create);
    await waitFor(() => expect(sent).toEqual([["POST", "/hackathons", { name: "City Day", problem_statement: "# a.txt\n\nFirst!", files: ["a.txt"], starter_from: null, confirmed: true, is_calibration: false }]]));
  });

  it("shows no error while files are read or before the Admin tries to save", async () => {
    known = { "a.txt": file("a.txt", "a.txt", null, { state: "READING" }) };
    open(<CreateForm />);
    expect(screen.queryByText(/Type the problem statement/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Create hackathon" }));
    expect(screen.getByText(/Type the problem statement/)).toBeDefined();
    drop("a.txt");
    expect(await screen.findByText("Reading the text…")).toBeDefined();
    expect(screen.queryByText(/Type the problem statement/)).toBeNull();
    expect(screen.getByRole("button", { name: "Create hackathon" })).toHaveProperty("disabled", true);
  });

  it("lets the Admin choose 0, 5 or 20 rows of a CSV", async () => {
    known = { "t.csv": csv("t.csv", 5) };
    open(<CreateForm />);
    drop("t.csv");
    await screen.findByText(/Text added from 1 file/);
    const select = screen.getByRole("combobox", { name: "Rows for the judges from t.csv" });
    expect([(select as HTMLSelectElement).value, ...within(select).getAllByRole("option").map((o) => o.textContent)]).toEqual(["5", "0", "5", "20"]);
    expect(screen.getByText(/Showing the first 5 of 30 rows/)).toBeDefined();
    await userEvent.selectOptions(select, "20");
    expect(screen.getByText(/Showing the first 20 of 30 rows/)).toBeDefined();
    await userEvent.selectOptions(select, "0");
    expect(screen.getByText(/Showing 0 of 30 rows/)).toBeDefined();
    expect((await box()).value).toBe(`# t.csv\n\n${known["t.csv"]!.rows!["0"]}`);
  });

  it("shows what a ZIP holds, what is skipped, and offers starter code", async () => {
    known = { "t.zip": file("t.zip", "t.zip", null, { state: "READY", kind: "ZIP", parts: [part("p1", "docs/Task.txt", "Task"), part("p2", "docs/old.txt", "Old"), part("p3", "docs/scan.pdf", null, { problem: "This PDF has no readable text." })], skipped: [{ path: "logo.png", reason: "Pictures and media are not used" }], skipped_total: 1, code: ["starter/app.py"], code_total: 1 }) };
    open(<CreateForm />);
    drop("t.zip");
    expect(await screen.findByText("3 documents found")).toBeDefined();
    expect(screen.getByText("Pictures and media are not used")).toBeDefined();
    expect(screen.getByRole("checkbox", { name: /scan.pdf/ })).toHaveProperty("disabled", true);
    await userEvent.click(screen.getByRole("checkbox", { name: /old.txt/ }));
    expect((await box()).value).toBe("# Task.txt\n\nTask");
    const starter = screen.getByRole("checkbox", { name: /Use as starter code/ });
    expect(starter).toHaveProperty("checked", false);
    await userEvent.click(starter);
    expect(screen.getByRole("checkbox", { name: /Use as starter code/ })).toHaveProperty("checked", true);
  });

  it("warns about emails and phone numbers", async () => {
    open(<CreateForm />);
    await userEvent.type(await box(), "Ask help@example.com or +44 20 7946 0958.");
    expect(screen.getByText("This text seems to contain 1 email address and 1 phone number.")).toBeDefined();
    expect(screen.getByText(/It will be sent to the LLMs.*help@example.com, \+44 20 7946 0958/)).toBeDefined();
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
    await userEvent.type(await box(), "A long text");
    expect(await screen.findByText(/9,000 of 8,000 tokens. The text is too long/)).toBeDefined();
    expect((await box()).value).toBe("A long text");
  });
});

const saved = { version: 1, text: "Old text", saved_at: "2026-12-01T10:00:00Z", files: [], tokens: 3, limit: 8000, versions: [] };
describe("changing it later", () => {
  it("after the start, shows projects and cost and needs a reason", async () => {
    answers["GET /hackathons/h1/problem"] = saved;
    answers["PUT /hackathons/h1/problem"] = { ...saved, version: 2, text: "Old text!" };
    check = { tokens: 4, limit: 8000, plan: { projects: 7, tokens: 1000, cost: 0.5, tokens_two_rounds: 2000, cost_two_rounds: 1 } };
    open(<ProblemPanel />);
    await screen.findByRole("radio", { name: "Preview" });
    expect(shown("Preview")).toBe(true);
    await userEvent.type(await box(), "!");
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
  it("asks when the server says that the projects were compared already", async () => {
    answers["GET /hackathons/h1/problem"] = saved;
    known = { "t.zip": file("t.zip", "t.zip", null, { state: "READY", kind: "ZIP", code: ["app.py"], code_total: 1 }) };
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const reply = await real(url, init);
      if (init.method !== "PUT") return reply;
      return JSON.parse(String(init.body)).compare_again ? new Response(JSON.stringify(saved)) : new Response(JSON.stringify({ error: { code: "CONFIRM_COMPARE_AGAIN", message: "Confirm" } }), { status: 409 });
    }));
    open(<ProblemPanel />);
    await screen.findByRole("radio", { name: "Preview" });
    drop("t.zip");
    await userEvent.click(await screen.findByRole("checkbox", { name: /Use as starter code/ }, { timeout: 4000 }));
    await userEvent.click(screen.getByRole("checkbox", { name: /I have read this text/ }));
    const save = screen.getByRole("button", { name: "Save problem statement" });
    await waitFor(() => expect(save).toHaveProperty("disabled", false), { timeout: 4000 });
    await userEvent.click(save);
    const dialog = within(await screen.findByRole("dialog", { name: "Compare all projects again?" }));
    expect(dialog.queryByRole("alert")).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "Use this starter code" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent.map(([, , body]) => (body as { compare_again?: true }).compare_again)).toEqual([undefined, true]);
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
