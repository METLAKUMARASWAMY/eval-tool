import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, RouterProvider, createMemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { Crashed, Root, createClient } from "@/root";

const me = { id: "1", name: "Asha", email: "asha@example.com", role: "ADMIN", must_change_password: false };
const signedOut = { error: { code: "NOT_AUTHENTICATED", message: "Please sign in to continue." } };
let replies: Record<string, [number, unknown]>;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const [status, body] = replies[url.replace("/api/v1", "").split("?")[0]!]!;
    return new Response(JSON.stringify(body), { status });
  }));
});
const open = () => render(<QueryClientProvider client={createClient()}><MemoryRouter><Root /></MemoryRouter></QueryClientProvider>);

async function signIn() {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Email"), "asha@example.com");
  await user.type(screen.getByLabelText("Password"), "any words here");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

it("explains when the browser drops the sign-in cookies", async () => {
  replies = { "/auth/me": [401, signedOut], "/auth/login": [200, me] };
  open();
  await signIn();
  expect((await screen.findByRole("alert")).textContent).toMatch(/did not keep your sign-in.*Safari/);
  expect(screen.queryByText("This did not load")).toBeNull();
});

it("returns to sign-in when the session ends, then signs in again", async () => {
  replies = { "/auth/me": [200, me], "/hackathons": [401, signedOut], "/auth/login": [200, me] };
  open();
  expect(await screen.findByText("Your session has ended. Please sign in again.")).toBeTruthy();
  replies["/hackathons"] = [200, { items: [] }];
  await signIn();
  expect(await screen.findByText("No hackathons yet")).toBeTruthy();
});

it("does not say the session ended on a first visit or after a wrong password", async () => {
  replies = { "/auth/me": [401, signedOut], "/auth/login": [401, { error: { code: "LOGIN_FAILED", message: "The email or password is not correct." } }] };
  open();
  await signIn();
  expect((await screen.findByRole("alert")).textContent).toBe("The email or password is not correct.");
  expect(screen.queryByText(/session has ended/)).toBeNull();
});

it("a crash shows a plain message, not technical details", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const Broken = () => { throw new Error("secret detail"); };
  render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <Broken />, errorElement: <Crashed /> }])} />);
  expect(await screen.findByText("This page stopped working")).toBeDefined();
  expect(document.body.textContent).not.toContain("secret detail");
});
