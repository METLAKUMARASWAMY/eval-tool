import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Outlet, RouterProvider, createMemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RubricPage } from "@/features/rubric/rubric-page";
import { EMPTY, problemsOf, totalOf } from "@/features/rubric/rules";
import { createClient } from "@/root";

const full = (name: string, max_marks: string) => ({ name, max_marks, description: "d", low: "l", medium: "m", high: "h" });

describe("rubric rules", () => {
  it("needs a total of exactly 100", () => {
    expect(totalOf([full("A", "33.3"), full("B", "33.3"), full("C", "33.4")])).toBe(100);
    expect(problemsOf([full("A", "33.3"), full("B", "33.3"), full("C", "33.4")])).toEqual([]);
    expect(problemsOf([full("A", "85")])).toEqual(["The marks add up to 85. They must total 100."]);
    expect(problemsOf([full("A", "60"), full("B", "40.5")])).toEqual(["The marks add up to 100.5. They must total 100."]);
  });
  it("lists what is missing", () => {
    expect(problemsOf([])).toEqual(["Add at least one criterion."]);
    expect(problemsOf([{ ...EMPTY, max_marks: "100" }])[0]).toBe("Criterion 1 needs a name, a description, a guide for low marks, a guide for medium marks, a guide for high marks.");
    expect(problemsOf([full("Idea", "50"), full("idea", "50")])).toEqual(["Two criteria have the name idea."]);
    expect(problemsOf([full("A", "100"), full("B", "1,5")])).toEqual(["B needs valid marks."]);
  });
});

const sent: [string, string, unknown][] = [];
const draft = { id: "r1", version: 1, status: "DRAFT", created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", used: false, total: 60, problems: [], criteria: [{ id: "c1", ...full("Idea", ""), max_marks: 60 }, { id: "c2", ...full("Demo", ""), max_marks: 25 }] };
const open = (role: string) => {
  const context = { me: { id: "1", name: "A", role }, hackathon: { id: "h1", name: "Open Day", status: "OPEN" } };
  const router = createMemoryRouter([{ element: <Outlet context={context} />, children: [{ path: "/rubric", element: <RubricPage /> }, { path: "/other", element: <p>Other page</p> }] }], { initialEntries: ["/rubric"] });
  render(<QueryClientProvider client={createClient()}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
};
beforeEach(() => {
  sent.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method !== "GET") sent.push([init.method!, url, init.body ? JSON.parse(String(init.body)) : null]);
    return new Response(JSON.stringify(url.endsWith("/rubrics") ? [draft] : url.includes("/hackathons?") ? { items: [] } : draft));
  }));
});

it("cannot be activated below 100, then saves and activates at 100", async () => {
  const user = userEvent.setup();
  open("ADMIN");
  const activate = await screen.findByRole("button", { name: "Activate" });
  expect((activate as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("The marks add up to 85. They must total 100.")).toBeTruthy();
  const marks = screen.getAllByLabelText("Marks")[1]!;
  await user.clear(marks);
  await user.type(marks, "40");
  await waitFor(() => expect((activate as HTMLButtonElement).disabled).toBe(false));
  await user.click(activate);
  await user.click(screen.getAllByRole("button", { name: "Activate" }).at(-1)!);
  await waitFor(() => expect(sent.map(([method, url]) => `${method} ${url}`)).toEqual(["PUT /api/v1/hackathons/h1/rubrics/r1", "POST /api/v1/hackathons/h1/rubrics/r1/activate"]));
  expect((sent[0]![2] as { criteria: { max_marks: string }[] }).criteria.map((c) => c.max_marks)).toEqual(["60", "40"]);
});

it("warns before unsaved changes are lost", async () => {
  const user = userEvent.setup();
  const router = open("ADMIN");
  await user.type((await screen.findAllByLabelText("Name"))[0]!, "s");
  void router.navigate("/other");
  await user.click(await screen.findByRole("button", { name: "Stay here" }));
  expect(screen.queryByText("Other page")).toBeNull();
  void router.navigate("/other");
  await user.click(await screen.findByRole("button", { name: "Leave without saving" }));
  expect(await screen.findByText("Other page")).toBeTruthy();
});

it("is read-only for a Viewer", async () => {
  open("VIEWER");
  expect(await screen.findByText("60 marks")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: /New version|Activate|Delete/ })).toBeNull();
});
