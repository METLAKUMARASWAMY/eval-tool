import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS ?? "test-results/screens";
const SIZES = [[1440, 900], [768, 1024], [390, 844]] as const;

/** Fails on script errors, blocked resources and anything loaded from another site. */
function watch(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && !m.text().includes("401") && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    if (!r.url().startsWith("data:") && new URL(r.url()).host !== new URL(page.url() === "about:blank" ? r.url() : page.url()).host) problems.push(`external: ${r.url()}`);
  });
  return problems;
}

async function check(page: Page, name: string, fullPage = true) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "sideways scrolling").toBeLessThanOrEqual(0);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(violations.map((v) => `${v.impact} ${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`)).toEqual([]);
}

for (const mode of ["light", "dark"] as const) {
  for (const [width, height] of SIZES) {
    test.describe(`${width} ${mode}`, () => {
      test.use({ viewport: { width, height }, colorScheme: mode });

      for (const screen of ["design", "dashboard", "review", "results"]) {
        const path = screen === "review" ? "reviews/sample" : screen;
        test(screen, async ({ page }) => {
          const problems = watch(page);
          await page.goto(`/preview/${path}`);
          await expect(page.locator("h1")).toBeVisible();
          await check(page, `${screen}-${width}-${mode}`);
          expect(problems).toEqual([]);
        });
      }

      test("login", async ({ page }) => {
        const problems = watch(page);
        await page.goto("/");
        await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
        await check(page, `login-${width}-${mode}`);
        expect(problems).toEqual([]);
      });

      test("review with code, errors and dialogs", async ({ page }) => {
        const problems = watch(page);
        await page.goto("/preview/reviews/sample");
        const form = page.getByRole("form", { name: "Final marks" });
        await form.getByText("Judge B", { exact: true }).click();
        await form.getByLabel("Functionality", { exact: true }).fill("20");
        await form.getByRole("button", { name: "Submit review" }).click();
        await expect(form.getByText("Explain this mark.")).toBeVisible();
        await check(page, `review-errors-${width}-${mode}`, false);
        await page.getByRole("button", { name: "src/pay.py:8-12" }).click();
        await expect(page.getByRole("region", { name: "Code viewer" })).toBeVisible();
        await check(page, `review-code-${width}-${mode}`, false);
        await form.getByText("Judge A", { exact: true }).click();
        await expect(page.getByRole("dialog", { name: "Replace the marks you entered?" })).toBeVisible();
        await check(page, `review-dialog-${width}-${mode}`, false);
        expect(problems).toEqual([]);
      });
    });
  }
}

test("charts have tables, and the menu follows the role", async ({ page }) => {
  await page.goto("/preview/dashboard");
  for (const title of ["Final scores", "Gap between judges", "Judge A against Judge B", "Average mark by criterion"]) {
    await page.getByRole("button", { name: `Show table: ${title}` }).click();
    await expect(page.getByRole("region", { name: `${title} table` })).toBeVisible();
  }
  await check(page, "dashboard-tables");
  await expect(page.getByRole("link", { name: "Plagiarism" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Needs attention" }).getByText("On hold")).toBeVisible();
  await page.getByLabel("View as").selectOption("VIEWER");
  await expect(page.getByRole("link", { name: "Plagiarism" })).toHaveCount(0);
  await expect(page.getByText("On hold")).toHaveCount(0);
  await expect(page.getByText("Model usage and cost")).toHaveCount(0);
  await check(page, "dashboard-viewer");
  await page.goto("/preview/plagiarism");
  await page.getByLabel("View as").selectOption("VIEWER");
  await expect(page.getByText("You do not have access to this page")).toBeVisible();
});

test("keyboard only: menu, search and hackathon switcher", async ({ page }) => {
  await page.goto("/preview/dashboard");
  await expect(page.locator("h1")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();
  await page.getByRole("button", { name: "Search teams" }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.type("copper");
  await expect(page.getByRole("dialog").getByRole("listitem").first()).toContainText("Copper");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: /Change hackathon/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemcheckbox").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitemcheckbox").nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Health Access Sprint. 41 submissions")).toBeVisible();
});
