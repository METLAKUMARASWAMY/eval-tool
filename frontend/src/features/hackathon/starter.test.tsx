import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Outlet, RouterProvider, createMemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { SetupPage } from "@/features/hackathon/setup-page";
import { createClient } from "@/root";

it("asks before all projects are compared again, also when the page still shows the time before the check", async () => {
  const sent: string[] = [];
  const setup = { id: "h1", name: "Open Day", status: "CLOSED", similarity_threshold: 50, checked: false, closed_at: null, starter_state: "READY", starter_problem: null, starter_file_name: "base.zip" };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("/api/v1", "");
    if (init.method === "DELETE") {
      sent.push(path);
      return path.endsWith("?compare_again=true") ? new Response(JSON.stringify(setup)) : new Response(JSON.stringify({ error: { code: "CONFIRM_COMPARE_AGAIN", message: "Confirm" } }), { status: 409 });
    }
    return path === "/hackathons/h1/setup" ? new Response(JSON.stringify(setup)) : new Response("{}", { status: 404 });
  }));
  const context = { me: { id: "me", name: "Ann", email: "a@example.com", role: "ADMIN", must_change_password: false }, hackathon: { id: "h1", name: "Open Day", status: "CLOSED" } };
  const router = createMemoryRouter([{ element: <Outlet context={context} />, children: [{ path: "*", element: <SetupPage /> }] }]);
  render(<QueryClientProvider client={createClient()}><RouterProvider router={router} /></QueryClientProvider>);

  await userEvent.click(await screen.findByRole("button", { name: "Remove" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Compare all projects again?" }));
  expect(sent).toEqual(["/hackathons/h1/starter"]);
  await userEvent.click(dialog.getByRole("button", { name: "Remove starter code" }));
  await waitFor(() => expect(sent).toEqual(["/hackathons/h1/starter", "/hackathons/h1/starter?compare_again=true"]));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});
