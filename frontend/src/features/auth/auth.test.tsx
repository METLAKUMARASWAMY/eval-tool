import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { ChangePasswordPage } from "@/features/auth/auth-page";
import { Root, createClient } from "@/root";

const me = { id: "1", name: "Ann", email: "a@example.com", role: "VIEWER", must_change_password: false };
let signedIn = false;
const sent: unknown[] = [];
beforeEach(() => {
  localStorage.clear();
  sent.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST" && url.endsWith("/auth/password")) { sent.push(JSON.parse(String(init.body))); return new Response(JSON.stringify(me)); }
    if (url.endsWith("/auth/me") && signedIn) return new Response(JSON.stringify(me));
    if (url.includes("/hackathons")) return new Response(JSON.stringify({ items: [], total: 0 }));
    return new Response(JSON.stringify({ error: { code: "NOT_AUTHENTICATED", message: "Please sign in to continue." } }), { status: 401 });
  }));
});
const open = () => render(<QueryClientProvider client={createClient()}><MemoryRouter><Root /></MemoryRouter></QueryClientProvider>);

it("explains an ended session after a reload, but not to a new visitor", async () => {
  signedIn = false;
  const first = open();
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeDefined();
  expect(screen.queryByText(/Your session has ended/)).toBeNull();
  first.unmount();
  signedIn = true;
  const second = open();
  expect(await screen.findByRole("heading", { name: "Hackathons" })).toBeDefined();
  second.unmount();
  signedIn = false;
  open();
  expect(await screen.findByText("Your session has ended. Please sign in again.")).toBeDefined();
});

it("comes back by itself after the server was away", async () => {
  signedIn = true;
  const works = globalThis.fetch;
  let away = true;
  vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => (away ? Promise.resolve(new Response("<html>502</html>", { status: 502 })) : works(url, init))));
  open();
  expect(await screen.findByRole("button", { name: "Try again" }, { timeout: 4000 })).toBeDefined();
  away = false;
  expect(await screen.findByRole("heading", { name: "Hackathons" }, { timeout: 6000 })).toBeDefined();
}, 12_000);

it("changes the own password while signed in", async () => {
  render(<QueryClientProvider client={createClient()}><ChangePasswordPage /></QueryClientProvider>);
  await userEvent.type(screen.getByLabelText("Current password"), "old password here");
  await userEvent.type(screen.getByLabelText("New password"), "four other words now");
  await userEvent.type(screen.getByLabelText("Repeat new password"), "four other words not");
  await userEvent.click(screen.getByRole("button", { name: "Save password" }));
  expect(await screen.findByText("The passwords do not match.")).toBeDefined();
  expect(sent).toEqual([]);
  await userEvent.clear(screen.getByLabelText("Repeat new password"));
  await userEvent.type(screen.getByLabelText("Repeat new password"), "four other words now");
  await userEvent.click(screen.getByRole("button", { name: "Save password" }));
  expect(await screen.findByText(/Your password is changed/)).toBeDefined();
  expect(sent).toEqual([{ current_password: "old password here", new_password: "four other words now" }]);
});

it("gives the focus back to the button that opened a dialog", async () => {
  const { Dialog } = await import("@/components/ui/dialog");
  const { useState } = await import("react");
  function Page() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>Open it</button><Dialog open={open} onOpenChange={setOpen} title="Hello"><input autoFocus aria-label="Inside" /></Dialog></>;
  }
  render(<Page />);
  await userEvent.click(screen.getByRole("button", { name: "Open it" }));
  expect(document.activeElement?.closest("[role=dialog]")).not.toBeNull();
  await userEvent.keyboard("{Escape}");
  expect(document.activeElement?.textContent).toBe("Open it");
});
