import { expect, test } from "@playwright/test";

// The test Admin must exist. Values come from the environment and are never printed.
const email = process.env.E2E_EMAIL ?? "";
const password = process.env.E2E_PASSWORD ?? "";
test.skip(!email || !password, "needs E2E_EMAIL and E2E_PASSWORD");

test("sign in, stay signed in after the access token goes, sign out", async ({ page, context }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Enter your password.")).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("The email or password is not correct.");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("No hackathons yet")).toBeVisible();

  const tokens = (await context.cookies()).filter((c) => c.name.endsWith("_token"));
  expect(tokens.filter((c) => c.httpOnly).map((c) => c.name).sort()).toEqual(["access_token", "refresh_token"]);
  expect(tokens.every((c) => c.secure && c.sameSite === "Strict")).toBe(true);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("token");
  expect(await page.evaluate(() => document.cookie)).not.toMatch(/access_token|refresh_token/);

  await context.clearCookies({ name: "access_token" });
  await page.reload();
  await expect(page.getByText("No hackathons yet")).toBeVisible();

  await page.getByRole("button", { name: /^Account/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});
