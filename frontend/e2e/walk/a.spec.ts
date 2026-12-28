import { test } from "@playwright/test";
import { Person, actual, admin, adminEmail, adminPassword, db, expect, expected, force, one, person, proof, shot, signIn, words } from "./walk";

let boss: Person;
test.beforeAll(async ({ browser }) => { boss = await admin(browser); });
const ENDED = "Your session has ended. Please sign in again.";
const live = (id: string) => one<{ n: number }>(`SELECT count(*) n FROM auth_sessions WHERE user_id = '${id}' AND revoked_at IS NULL AND expires_at > now()`).n;

test("A1 Correct sign-in works, and a wrong email and a wrong password look the same", async ({ page }) => {
  expected("Signed in with the right password. The same message, status and form for a wrong email and a wrong password.");
  const seen: string[] = [];
  for (const [user, secret] of [[adminEmail, words()], [`nobody-${words().slice(0, 8)}@example.com`, words()]]) {
    const answer = page.waitForResponse((r) => r.url().endsWith("/auth/login"));
    await signIn(page, user!, secret!);
    const reply = await answer;
    const { error } = await reply.json();
    seen.push(`${reply.status()} ${error.code} ${error.message} | ${await page.getByRole("alert").innerText()}`);
  }
  await shot(page, "A1-wrong");
  expect(seen[0]).toBe(seen[1]);
  const last = db<{ action: string }>("SELECT action FROM audit_log ORDER BY id DESC LIMIT 2").map((r) => r.action);
  expect(last).toEqual(["LOGIN_FAILED", "LOGIN_FAILED"]);
  await signIn(page, adminEmail, adminPassword);
  await expect(page.getByRole("heading", { name: "Hackathons" })).toBeVisible();
  expect(one<{ action: string }>("SELECT action FROM audit_log ORDER BY id DESC LIMIT 1").action).toBe("LOGIN");
  actual(`Both: ${seen[0]}. The database logged two LOGIN_FAILED and one LOGIN.`);
  proof("test_auth: wrong_email_and_wrong_password_take_similar_time");
});

test("A2 Too many attempts are refused with a clear message", async ({ page }) => {
  expected("After 5 failures for one email, a clear message with a waiting time. Also with the right password.");
  const user = `slow-${words().slice(0, 8)}@example.com`;
  for (let i = 0; i < 5; i++) { await signIn(page, user, words()); await expect(page.getByRole("alert")).toHaveText("The email or password is not correct."); }
  await signIn(page, user, words());
  await expect(page.getByRole("alert")).toHaveText(/^Too many requests\. Please wait \d+ seconds and try again\.$/);
  await shot(page, "A2-too-many");
  actual(await page.getByRole("alert").innerText());
  proof("test_auth: sixth_login_in_a_minute_gets_429, repeated_failures_slow_down_known_and_unknown_emails");
});

test("A3 Sign-out, password change, role change and turning off end the old session", async ({ browser }) => {
  expected("After each of the four, the old browser is sent to the sign-in page, and the database has no live session for it.");
  const seen: string[] = [];
  // Sign-out: a copy of the cookies does not work any more.
  const first = await person(browser, boss, "VIEWER", "Signs Out");
  const copy = await first.context.cookies();
  await first.page.getByRole("button", { name: /^Account/ }).click();
  await first.page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(first.page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await first.context.addCookies(copy);
  await first.page.reload();
  await expect(first.page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(live(first.id)).toBe(0);
  seen.push("sign-out");
  // Password change: the other browser of the same person ends, this one goes on.
  const two = await person(browser, boss, "VIEWER", "Two Browsers");
  const other = await (await browser.newContext()).newPage();
  await signIn(other, two.email, two.password);
  await expect(other.getByRole("heading", { name: "Hackathons" })).toBeVisible();
  await two.page.getByRole("button", { name: /^Account/ }).click();
  await two.page.getByRole("menuitem", { name: /password/i }).click();
  const fresh = words();
  await two.page.getByLabel("Current password").fill(two.password);
  await two.page.getByLabel("New password", { exact: true }).fill(fresh);
  await two.page.getByLabel("Repeat new password").fill(fresh);
  await two.page.getByRole("button", { name: "Save password" }).click();
  await expect(two.page.getByText(/Your password is changed/)).toBeVisible();
  await shot(two.page, "A3-change-password");
  await other.reload();
  await expect(other.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(live(two.id)).toBe(1);
  seen.push("password change");
  for (const [name, change] of [["role change", { role: "REVIEWER" }], ["turned off", { is_active: false }]] as const) {
    const one = await person(browser, boss, "VIEWER", `Person ${name}`);
    await boss.json(`/users/${one.id}`, "PATCH", change);
    expect(live(one.id)).toBe(0);
    expect((await one.api("GET", "/auth/me")).status()).toBe(401);
    await one.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
    await expect(one.page.getByText(ENDED)).toBeVisible();
    seen.push(name);
  }
  actual(`Ended at once: ${seen.join(", ")}.`);
  proof("test_auth: logout_ends_the_session_even_if_the_token_was_copied, password_change_ends_other_sessions, admin_changes_end_the_users_sessions");
});

test("A4 An expired session returns to the sign-in page with a clear message", async ({ browser }) => {
  expected(ENDED);
  const one = await person(browser, boss, "VIEWER", "Expires Soon");
  force(`UPDATE auth_sessions SET expires_at = now() - interval '1 second' WHERE user_id = '${one.id}'`);
  await one.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  await expect(one.page.getByText(ENDED)).toBeVisible();
  await expect(one.page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await shot(one.page, "A4-expired");
  expect((await one.api("POST", "/auth/refresh")).status()).toBe(401);
  await signIn(one.page, one.email, one.password);
  await expect(one.page.getByRole("heading", { name: "Hackathons" })).toBeVisible();
  // And when somebody opens the app again after days, with only old cookies.
  force(`UPDATE auth_sessions SET expires_at = now() - interval '1 second' WHERE user_id = '${one.id}'`);
  await one.page.reload();
  await expect(one.page.getByText(ENDED)).toBeVisible();
  actual("The message appears on an open page and after a reload. Signing in again works.");
});

test("A5 Accounts: create, assign, reset, turn off, and refuse weak passwords", async ({ browser }) => {
  expected("A Reviewer and a Viewer are created on the screen, get their hackathon, a new password and are turned off. Weak passwords are refused.");
  const name = `Access ${words().slice(0, 4)}`;
  const { id } = await boss.json("/hackathons", "POST", { name, problem_statement: "Build it.", confirmed: true });
  const { page } = boss;
  const temporary: Record<string, string> = {};
  const mail = (role: string) => `${role.toLowerCase()}-${id.slice(0, 8)}@example.com`;
  await page.goto("/accounts");
  const find = async (words: string) => { await page.getByLabel("Name or email").fill(words); await page.getByRole("button", { name: "Search", exact: true }).click(); };
  for (const role of ["Reviewer", "Viewer"]) {
    await page.getByRole("button", { name: "New account" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(`New ${role}`);
    await dialog.getByLabel("Email").fill(mail(role));
    await dialog.getByLabel("Role").selectOption({ label: role });
    await dialog.getByRole("checkbox", { name }).check();
    await dialog.getByRole("button", { name: "Create account" }).click();
    temporary[role] = await dialog.getByTestId("temporary-password").innerText();
    await dialog.getByRole("button", { name: "Done" }).click();
    await find(mail(role));
    await expect(page.getByRole("row", { name: new RegExp(` ${mail(role)}`) })).toContainText(name);
    const row = one<{ role: string; must_change_password: boolean; hash: string; n: number }>(`SELECT role, must_change_password, password_hash hash, (SELECT count(*) FROM hackathon_members m WHERE m.user_id = u.id AND m.hackathon_id = '${id}') n FROM users u WHERE email = '${mail(role)}'`);
    expect([row.role, row.must_change_password, row.n]).toEqual([role.toUpperCase(), true, 1]);
    expect(row.hash).toMatch(/^\$argon2id\$/);
    const listed = (await boss.json("/users?page_size=100")).items.find((u: { email: string }) => u.email === mail(role));
    expect(listed.hackathons).toEqual([{ id, name }]);
  }
  await shot(page, "A5-accounts");
  const own = await (await browser.newContext()).newPage();
  await signIn(own, mail("Reviewer"), temporary.Reviewer!);
  const weak: string[] = [];
  for (const bad of ["short", "password123456", `reviewer-${id.slice(0, 8)}`, "aaaaaaaaaaaaaa"]) {
    await own.getByLabel("Temporary password").fill(temporary.Reviewer!);
    await own.getByLabel("New password", { exact: true }).fill(bad);
    await own.getByLabel("Repeat new password").fill(bad);
    await own.getByRole("button", { name: "Save password" }).click();
    await expect(own.getByRole("heading", { name: "Choose your password" })).toBeVisible();
    weak.push(`${bad.length} characters: ${(await own.getByRole("alert").or(own.locator("[id$=-error]")).first().innerText()).trim()}`);
  }
  await shot(own, "A5-weak-password");
  // A new temporary password replaces the old one, on the screen.
  await find(mail("Reviewer"));
  await page.getByRole("row", { name: new RegExp(` ${mail("Reviewer")}`) }).getByRole("button", { name: /Change/ }).click();
  await page.getByRole("button", { name: "Reset password" }).click();
  await page.getByRole("button", { name: "Create a new password" }).click();
  const second = await page.getByTestId("temporary-password").innerText();
  await page.getByRole("button", { name: "Done" }).click();
  expect(second).not.toBe(temporary.Reviewer);
  const again = await (await browser.newContext()).newPage();
  await signIn(again, mail("Reviewer"), temporary.Reviewer!);
  await expect(again.getByRole("alert")).toHaveText("The email or password is not correct.");
  await signIn(again, mail("Reviewer"), second);
  await expect(again.getByRole("heading", { name: "Choose your password" })).toBeVisible();
  await find(mail("Viewer"));
  await page.getByRole("row", { name: new RegExp(` ${mail("Viewer")}`) }).getByRole("button", { name: /Change/ }).click();
  await page.getByRole("button", { name: "Turn off", exact: true }).click();
  await page.getByRole("button", { name: "Turn off account" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(one<{ is_active: boolean }>(`SELECT is_active FROM users WHERE email = '${mail("Viewer")}'`).is_active).toBe(false);
  const off = await (await browser.newContext()).newPage();
  await signIn(off, mail("Viewer"), temporary.Viewer!);
  await expect(off.getByRole("alert")).toHaveText("The email or password is not correct.");
  actual(`Both accounts work and match the database. Weak passwords: ${weak.join("; ")}`);
  proof("test_auth: weak_or_reused_passwords_are_refused");
});

test("A6 The app never loses its last active Admin", async ({ browser }) => {
  expected("An Admin cannot change the own role or status, and two Admins cannot turn each other off at the same moment.");
  const count = () => one<{ n: number }>("SELECT count(*) n FROM users WHERE role = 'ADMIN' AND is_active").n;
  for (const change of [{ is_active: false }, { role: "VIEWER" }]) expect((await boss.refused("PATCH", `/users/${boss.id}`, change)).status).toBe(403);
  await boss.page.goto("/accounts");
  await boss.page.getByLabel("Name or email").fill(adminEmail);
  await boss.page.getByRole("button", { name: "Search", exact: true }).click();
  await boss.page.getByRole("row", { name: new RegExp(adminEmail) }).getByRole("button", { name: /Change/ }).click();
  await expect(boss.page.getByRole("dialog").getByLabel("Role")).toBeDisabled();
  await expect(boss.page.getByRole("dialog").getByRole("button", { name: "Turn off" })).toHaveCount(0);
  await boss.page.keyboard.press("Escape");
  const left: number[] = [];
  for (let round = 0; round < 12; round++) {
    const [a, b] = [await person(browser, boss, "ADMIN", "Admin A"), await person(browser, boss, "ADMIN", "Admin B")];
    // Everybody else is no active Admin during the race.
    force(`UPDATE users SET is_active = false WHERE role = 'ADMIN' AND id NOT IN ('${a.id}', '${b.id}')`);
    await Promise.all([a.api("PATCH", `/users/${b.id}`, { is_active: false }), b.api("PATCH", `/users/${a.id}`, round % 2 ? { role: "VIEWER" } : { is_active: false })]);
    left.push(count());
    force(`UPDATE users SET is_active = (id = '${boss.id}') WHERE role = 'ADMIN'`);
    await a.context.close(); await b.context.close();
  }
  actual(`Active Admins left after 12 races: ${left.join(", ")}.`);
  expect(Math.min(...left)).toBeGreaterThan(0);
});
