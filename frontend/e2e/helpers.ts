import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, type Page, expect } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS ?? "test-results/screens";
export const SIZES = [[1440, 900], [768, 1024], [390, 844]] as const;

// scripts/test-app.sh creates this temporary Admin in a temporary database.
export const email = process.env.E2E_EMAIL ?? "";
export const password = process.env.E2E_PASSWORD ?? "";
export const words = () => `${crypto.randomUUID()} ${crypto.randomUUID()}`.slice(0, 60);

const shooting = new WeakSet<Page>();

/** Fails on script errors, blocked resources and anything loaded from another site. */
export function watch(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => {
    // In WebKit, Playwright adds a style of its own while it takes a picture. The security policy blocks it.
    if (shooting.has(page) && /style-src-elem inline|Refused to apply a stylesheet/.test(m.text())) return;
    if (m.type() === "error" && !/status of 4(01|09|22)/.test(m.text())) problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  // Chrome does not show every blocked script in the console, so ask the page itself.
  void page.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => console.error(`blocked by the security policy: ${e.violatedDirective} ${e.blockedURI}`)));
  page.on("request", (r) => {
    if (!r.url().startsWith("data:") && new URL(r.url()).host !== new URL(page.url() === "about:blank" ? r.url() : page.url()).host) problems.push(`external: ${r.url()}`);
  });
  return problems;
}

/** Takes a screenshot, then checks for sideways scrolling and accessibility problems. */
export async function check(page: Page, name: string, fullPage = true) {
  await page.evaluate(() => document.fonts.ready);
  // Colours fade for 0.15 s after a change of the theme. Check the finished page, not the fade.
  await page.waitForFunction(() => !document.getAnimations().some((a) => a instanceof CSSTransition && a.playState === "running"));
  if (fullPage) await page.evaluate(() => window.scrollTo(0, 0));
  shooting.add(page);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
  await page.evaluate(() => new Promise(requestAnimationFrame)); // Its messages have arrived now.
  shooting.delete(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect.soft(overflow, `${name} sideways scrolling`).toBeLessThanOrEqual(0);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect.soft(violations.map((v) => `${name} ${v.impact} ${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`)).toEqual([]);
}

export async function signIn(page: Page, user: string, secret: string) {
  await page.goto("/");
  await page.getByLabel("Email").fill(user);
  await page.getByLabel("Password").fill(secret);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Calls the API as the page would, with its cookies and CSRF header. */
export async function call(request: APIRequestContext, page: Page, method: string, path: string, data?: unknown) {
  const csrf = (await page.context().cookies()).find((c) => c.name === "csrf_token")!.value;
  return request.fetch(`/api/v1${path}`, { method, data, headers: { "x-csrf-token": csrf } });
}

/** Adds one complete criterion to the open rubric draft. */
export async function criterion(page: Page, index: number, name: string, marks: string) {
  await page.getByRole("button", { name: "Add criterion" }).click();
  const box = page.getByRole("group", { name: `Criterion ${index}` });
  await box.getByLabel("Name").fill(name);
  await box.getByLabel("Marks", { exact: true }).fill(marks);
  await box.getByLabel("What to look at").fill(`How good is the ${name.toLowerCase()}?`);
  for (const level of ["Low", "Medium", "High"]) await box.getByLabel(`${level} marks when`).fill(`${level} level of ${name.toLowerCase()}.`);
}
