import { expect, test } from "@playwright/test";
import { SIZES, check, watch } from "./helpers";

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

test("keyboard only: menu, search and hackathon switcher", async ({ page, browserName }) => {
  await page.goto("/preview/dashboard");
  await expect(page.locator("h1")).toBeVisible();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab"); // Safari reaches links with Option and Tab.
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
  await expect(page.getByText("Health Access Sprint. 41 projects")).toBeVisible();
});

for (const late of [0, 100]) test(`the focus stays where the person went after closing a menu or dialog, delay ${late} ms`, async ({ page }) => {
  // Work that the page puts off for a moment can come later, like on a busy computer.
  await page.addInitScript((wait) => {
    const real = window.setTimeout;
    window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => real(run, ms || wait, ...rest)) as typeof window.setTimeout;
  }, late);
  await page.goto("/preview/dashboard");
  const search = page.getByRole("button", { name: "Search teams" }), field = page.getByRole("searchbox", { name: "Team name" });
  const switcher = page.getByRole("button", { name: /Change hackathon/ }), choice = page.getByRole("menuitemcheckbox");
  const open = async (button: typeof search) => { await button.focus(); await page.keyboard.press("Enter"); };
  const close = async (what: typeof search) => { await page.keyboard.press("Escape"); await expect(what).toHaveCount(0); };

  await open(search);
  await expect(field).toBeFocused();
  await close(field);
  await open(switcher); // Right after the dialog.
  await expect(choice.first()).toBeVisible();
  await page.waitForTimeout(400);
  await expect(choice.first()).toBeFocused();

  await close(choice);
  await open(search); // Right after the menu.
  await expect(field).toBeVisible();
  await page.waitForTimeout(400);
  await expect(field).toBeFocused();

  // Without another choice, the focus goes back to the button that opened it.
  await close(field);
  await expect(search).toBeFocused();
  await open(switcher);
  await expect(choice.first()).toBeFocused();
  await close(choice);
  await expect(switcher).toBeFocused();
  await switcher.click(); // A click on the page closes the menu too, and the focus stays on the page.
  await expect(choice.first()).toBeVisible();
  await page.locator("h1").click();
  await expect(choice).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(page.locator("#content")).toBeFocused();
});
