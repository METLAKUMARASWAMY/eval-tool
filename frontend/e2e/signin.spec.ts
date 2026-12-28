import { expect, test } from "@playwright/test";
import { call, email, password, signIn, words } from "./helpers";

test.skip(!email || !password, "run it with scripts/test-app.sh");

test("correct login, protected cookies, and a session that renews itself", async ({ page, context, browserName }) => {
  await signIn(page, email, password);
  await expect(page.getByRole("heading", { name: "Hackathons" })).toBeVisible();
  // Safari does not keep secure cookies on http://localhost, so this copy runs without them. With https they are always secure.
  const secure = browserName !== "webkit" || !!process.env.E2E_URL?.startsWith("https:");
  const tokens = (await context.cookies()).filter((c) => c.name.endsWith("_token"));
  expect(tokens.filter((c) => c.httpOnly).map((c) => c.name).sort()).toEqual(["access_token", "refresh_token"]);
  expect(tokens.every((c) => c.secure === secure && c.sameSite === "Strict")).toBe(true);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("token");
  expect(await page.evaluate(() => document.cookie)).not.toMatch(/access_token|refresh_token/);
  await context.clearCookies({ name: "access_token" });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Hackathons" })).toBeVisible();
});

test("wrong password", async ({ page, context }) => {
  await signIn(page, email, words());
  await expect(page.getByRole("alert")).toHaveText("The email or password is not correct.");
  await expect(page.getByLabel("Password")).toHaveValue("");
  expect((await context.cookies()).filter((c) => c.name.endsWith("_token"))).toEqual([]);
});

test("logout ends the session on the server too", async ({ page, context }) => {
  await signIn(page, email, password);
  await expect(page.getByRole("heading", { name: "Hackathons" })).toBeVisible();
  const copied = (await context.cookies()).filter((c) => c.name.endsWith("_token"));
  await page.getByRole("button", { name: /^Account/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByText("Your session has ended")).toHaveCount(0);
  await context.addCookies(copied);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("a new user sets a password, then an Admin ends their session", async ({ page, browser }) => {
  await signIn(page, email, password);
  await expect(page.getByRole("heading", { name: "Hackathons" })).toBeVisible();
  const viewer = `viewer-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const [temporary, own] = [words(), words()];
  const created = await call(page.request, page, "POST", "/users", { name: "Temporary viewer", email: viewer, role: "VIEWER", temporary_password: temporary });
  expect(created.status()).toBe(201);

  const other = await (await browser.newContext()).newPage();
  await signIn(other, viewer, temporary);
  await expect(other.getByRole("heading", { name: "Choose your password" })).toBeVisible();
  await other.getByLabel("Temporary password").fill(temporary);
  await other.getByLabel("New password", { exact: true }).fill(own);
  await other.getByLabel("Repeat new password").fill(own);
  await other.getByRole("button", { name: "Save password" }).click();
  await expect(other.getByRole("heading", { name: "Hackathons" })).toBeVisible();

  const { id } = await created.json();
  expect((await call(page.request, page, "PATCH", `/users/${id}`, { is_active: false })).status()).toBe(200);
  await other.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true }))); // Returning to the tab reloads the data.
  await expect(other.getByText("Your session has ended. Please sign in again.")).toBeVisible();
  await signIn(other, viewer, own);
  await expect(other.getByRole("alert")).toHaveText("The email or password is not correct.");
});
