import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";
import { SIZES, call, check, criterion, email, password, signIn, watch, words } from "./helpers";

test.skip(!email || !password, "run it with scripts/test-app.sh");
const SHOTS = process.env.E2E_SHOTS ?? "test-results/screens";
const SEEDED = process.env.E2E_SEEDED ?? "";
const settled = (page: Page) => expect(page.getByRole("status").filter({ hasText: /^Loading/ })).toHaveCount(0);

test("dashboard, results, leaderboard, CSV and usage with 200 teams", async ({ page, browser }) => {
  test.setTimeout(420_000);
  const problems = watch(page);
  const base = `/h/${SEEDED}`;
  await signIn(page, email, password);
  await expect(page.getByRole("link", { name: "Two Hundred Teams" })).toBeVisible();
  const get = async (path: string) => (await call(page.request, page, "GET", `/hackathons/${SEEDED}${path}`)).json();

  await test.step("every number on the dashboard opens a list with that many projects", async () => {
    await page.getByRole("link", { name: "Two Hundred Teams" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    const progress = page.getByRole("region", { name: "Progress" });
    await expect(progress).toBeVisible();
    const links: [string, number][] = [];
    for (const area of [progress, page.getByRole("region", { name: "Needs attention" })]) {
      for (const link of await area.getByRole("link").all()) links.push([(await link.getAttribute("href"))!, Number((await link.innerText()).match(/\d+/)![0])]);
    }
    for (const title of ["Final scores", "Gap between judges"]) {
      await page.getByRole("button", { name: `Show table: ${title}` }).click();
      for (const row of await page.getByRole("region", { name: `${title} table` }).getByRole("row").all()) {
        const link = row.getByRole("link");
        if (await link.count()) links.push([(await link.getAttribute("href"))!, Number(await row.getByRole("cell").last().innerText())]);
      }
    }
    for (const link of await page.getByRole("link", { name: /^Open .*\d+ projects/ }).all()) links.push([(await link.getAttribute("href"))!, Number((await link.innerText()).match(/\d+/)![0])]);
    expect(links.length).toBeGreaterThan(30);
    for (const [href, count] of links) {
      await page.goto(href);
      await expect(page.getByRole("status").filter({ hasText: /^\d+ projects?$/ }), href).toHaveText(`${count} project${count === 1 ? "" : "s"}`);
    }
  });

  await test.step("a click on a bar opens its projects", async () => {
    await page.goto(`${base}/dashboard`);
    await page.locator(".recharts-bar-rectangle path").first().click();
    await expect(page.getByText(/^Final score \d+ to/)).toBeVisible();
  });

  await test.step("the leaderboard is quick, ranked and provisional", async () => {
    await page.goto(`${base}/results?size=100`);
    await expect(page.getByRole("row")).toHaveCount(101);
    const started = Date.now();
    await page.getByText("Leaderboard", { exact: true }).click();
    await expect(page.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "148 projects" })).toBeVisible();
    const time = Date.now() - started;
    process.stdout.write(`SPEED leaderboard with 100 rows on the screen: ${time} ms\n`);
    expect(time).toBeLessThan(2000);
    await expect(page.getByText("Provisional", { exact: true })).toBeVisible();
    const cells = await page.getByRole("row").evaluateAll((rows) => rows.slice(1).map((r) => [...r.querySelectorAll("td")].slice(0, 4).map((c) => (c as HTMLElement).innerText.trim())));
    const scores = cells.map((c) => Number(c[3]));
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    for (const [i, c] of cells.entries()) expect(Number(c[0])).toBe(scores.indexOf(scores[i]!) + 1);
    expect(new Set(cells.map((c) => c[0])).size).toBeLessThan(cells.length); // Equal scores exist and share a rank.
    expect(cells.some((c) => /hold|Disqualified/.test(c[2]!))).toBe(false);
  });

  await test.step("the header stays visible, and columns can be hidden", async () => {
    await page.evaluate(() => window.scrollTo(0, 1500));
    const top = await page.getByRole("columnheader", { name: "Team" }).evaluate((e) => e.getBoundingClientRect().top);
    expect(Math.round(top)).toBe(56);
    await check(page, "results-scrolled", false);
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Gap" }).click();
    await expect(page.getByRole("columnheader", { name: "Gap" })).toHaveCount(0);
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Gap" }).click();
  });

  await test.step("the CSV file has the filtered rows, and formulas are harmless", async () => {
    await page.goto(`${base}/results`);
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export CSV" }).click()]);
    await file.saveAs(`${SHOTS}/results.csv`);
    const text = await readFile(`${SHOTS}/results.csv`, "utf8");
    expect(file.suggestedFilename()).toBe("results.csv");
    expect(text.trim().split("\r\n")).toHaveLength(201);
    for (const name of [`"'=HYPERLINK(""http`, "'+Plus Team", "'-Minus Team", "'@At Team"]) expect(text).toContain(name);
    expect(text).not.toMatch(/(^|,)"?[=+\-@]/m);
    expect(text).toContain("Provisional");
  });

  await test.step("a Viewer sees counts and names only", async () => {
    const own = words();
    const address = `val-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const temporary = words();
    const { id } = await (await call(page.request, page, "POST", "/users", { name: "Val Viewer", email: address, role: "VIEWER", temporary_password: temporary })).json();
    await call(page.request, page, "PUT", `/hackathons/${SEEDED}/members/${id}`);
    const viewer = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await signIn(viewer, address, temporary);
    await viewer.getByLabel("Temporary password").fill(temporary);
    await viewer.getByLabel("New password", { exact: true }).fill(own);
    await viewer.getByLabel("Repeat new password").fill(own);
    await viewer.getByRole("button", { name: "Save password" }).click();
    const seen: string[] = [];
    viewer.on("response", async (r) => { if (r.url().includes(`/hackathons/${SEEDED}/`)) { const text = await r.text().catch(() => ""); if (text) seen.push(`${new URL(r.url()).pathname} ${text}`); } });
    await viewer.getByRole("link", { name: "Two Hundred Teams" }).click();
    await expect(viewer.getByText("Scores and the leaderboard appear here after the results are published.")).toBeVisible();
    await check(viewer, "p5-viewer-dashboard");
    await viewer.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Results" }).click();
    await expect(viewer.getByRole("columnheader", { name: /Judge|Gap/ })).toHaveCount(0);
    await settled(viewer);
    await check(viewer, "p5-viewer-results");
    for (const name of ["dashboard", "results"]) await expect.poll(() => seen.some((s) => s.includes(`/${name} {`)), { timeout: 15_000 }).toBe(true);
    for (const path of ["usage", "audit", "calibration"]) {
      await viewer.goto(`/${path}`);
      await expect(viewer.getByText("You do not have access to this page")).toBeVisible();
    }
    expect(seen.join(" ")).not.toMatch(/judge|gap|hold|similar|PRIVATE|cost|budget/i);
  });

  await test.step("the usage page has the same total as the dashboard", async () => {
    const spent = (await get("/dashboard")).usage.spent_usd as number;
    await page.goto("/usage");
    await expect(page.getByRole("region", { name: "By hackathon" }).getByRole("listitem").filter({ hasText: "Two Hundred Teams" })).toContainText(`$${spent.toFixed(2)}`);
    await expect(page.getByText("Nothing was paid", { exact: false })).toBeVisible();
  });

  await test.step("every new view at every size, light and dark", async () => {
    const pages = { "p5-dashboard": `${base}/dashboard`, "p5-results": `${base}/results`, "p5-leaderboard": `${base}/results?has=score&sort=rank`, "p5-usage": "/usage", "p5-audit": "/audit", "p5-queue": `${base}/queue` };
    for (const colorScheme of ["light", "dark"] as const) {
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme });
        for (const [title, path] of Object.entries(pages)) {
          await page.goto(path);
          await expect(page.locator("h1")).toBeVisible();
          await settled(page);
          await check(page, `${title}-${width}-${colorScheme}`);
        }
      }
    }
  });
  expect(problems).toEqual([]);
});

const PAST: Record<string, string> = {
  "Past express budget": "70", "Past express carpool": "84", "Past express plants": "58", "Past express quiz": "77", "Past express tickets": "91",
  "Past flask clinic": "50", "Past flask habits": "72", "Past flask library": "65", "Past flask parking": "74", "Past flask polls": "68",
};

test("calibration with ten past projects, and the audit log", async ({ page }) => {
  test.setTimeout(420_000);
  const problems = watch(page);
  await signIn(page, email, password);
  const nav = async (label: string) => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: label, exact: true }).click();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(label);
  };
  const name = `Spring 2026 projects ${crypto.randomUUID().slice(0, 4)}`;

  await test.step("prepare the set", async () => {
    await nav("Calibration");
    await page.getByRole("button", { name: "New calibration set" }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Problem statement").fill("Build something that helps people in your city.");
    await page.getByRole("checkbox", { name: /I have read this text/ }).check();
    await page.getByRole("button", { name: "Create set" }).click();
    await page.getByRole("button", { name: "New version" }).click();
    await page.getByRole("button", { name: "Create draft" }).click();
    await criterion(page, 1, "Working product", "60");
    await criterion(page, 2, "Code quality", "40");
    await page.getByRole("button", { name: "Activate" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Activate" }).click();
    await expect(page.getByText("Active", { exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Results" })).toHaveCount(0);
    await nav("Setup");
    await page.getByRole("button", { name: "Open for uploads" }).click();
    await expect(page.getByRole("button", { name: "Close submissions" })).toBeVisible();
    await nav("Upload");
    await page.locator("input[type=file]").setInputFiles(Object.keys(PAST).map((n) => fileURLToPath(new URL(`../../samples/calibration/${n.toLowerCase().replaceAll(" ", "-")}.zip`, import.meta.url))));
    await page.getByRole("button", { name: "Upload 10 projects" }).click();
    await expect(page.getByText(/^10 uploaded/)).toBeVisible({ timeout: 30_000 });
    await nav("Setup");
    await page.getByRole("button", { name: "Close submissions" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close submissions" }).click();
    await expect(page.getByText(/^Closed/)).toBeVisible();
  });
  const id = new URL(page.url()).pathname.split("/")[2]!;

  await test.step("human scores first, then the cost, then three repeats", async () => {
    await nav("Runs and scores");
    await expect(page.getByText("10 projects have no human score.")).toBeVisible({ timeout: 90_000 });
    await expect(page.getByRole("button", { name: "Start a run" })).toBeDisabled();
    for (const [team, score] of Object.entries(PAST)) await page.getByLabel(team, { exact: true }).fill(score);
    await check(page, "calibration-scores");
    await page.getByRole("button", { name: "Save scores" }).click();
    await expect(page.getByText("Before a run can start")).toHaveCount(0, { timeout: 90_000 });
    await page.getByRole("button", { name: "Start a run" }).click();
    await expect(page.getByRole("dialog")).toContainText("If all need round 2");
    await check(page, "calibration-start", false);
    await page.getByRole("dialog").getByRole("button", { name: "Start" }).click();
    await expect(page.getByText(/^Repeat 1 of 3/)).toBeVisible();
    await expect(page.getByText("Test mode, not real accuracy").first()).toBeVisible();
    await check(page, "calibration-running");
  });

  await test.step("the results say honestly which targets were missed", async () => {
    await expect(page.getByRole("heading", { name: "Results of run 1" })).toBeVisible({ timeout: 240_000 });
    await expect(page.getByText("Test mode, not real accuracy").first()).toBeVisible();
    const app = page.getByRole("region", { name: "Accuracy numbers" });
    await expect(app.getByRole("row", { name: /^Average distance/ }).getByRole("cell").first()).toHaveText(/4\.30\s*Target met/);
    await expect(app.getByRole("row", { name: /^Within 5 marks/ }).getByRole("cell").first()).toHaveText(/70\.0%\s*Target missed/);
    await expect(app.getByRole("row", { name: /with direction/ }).getByRole("cell").first()).toHaveText("+3.50");
    await expect(app.getByRole("row", { name: /^Results compared/ }).getByRole("cell").first()).toHaveText("30");
    for (const colorScheme of ["light", "dark"] as const) {
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme });
        await check(page, `p5-calibration-${width}-${colorScheme}`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Hackathons" })).toBeVisible();
    await expect(page.getByRole("link", { name })).toHaveCount(0);
    expect((await call(page.request, page, "GET", `/hackathons/${id}/results`)).status()).toBe(409);
  });

  await test.step("the audit log shows who did what, and is complete", async () => {
    await nav("Audit log");
    await page.getByRole("button", { name: "Check the log" }).click();
    await expect(page.getByText(/No changed or deleted entries/)).toBeVisible();
    const code = await page.getByTestId("audit-code").innerText();
    const entries = await page.locator("dd").filter({ hasText: /^\d+$/ }).first().innerText();
    await check(page, "audit-checked");
    await page.getByText("Compare with values you saved earlier").click();
    await page.getByLabel("Number of entries").fill(entries);
    await page.getByLabel("Code", { exact: true }).fill(code);
    await page.getByRole("button", { name: "Check the log" }).click();
    await expect(page.getByText("Your saved code is still correct.")).toBeVisible();
    await page.getByLabel("Code", { exact: true }).fill(code.replace(/^./, code.startsWith("0") ? "1" : "0"));
    await page.getByRole("button", { name: "Check the log" }).click();
    await expect(page.getByText("Your saved code does not match any more.", { exact: false })).toBeVisible();
    await page.getByLabel("Action").selectOption({ label: "Changed human scores" });
    const entry = page.getByRole("listitem").filter({ hasText: "Changed human scores" }).first();
    await entry.getByText("Details").click();
    await expect(entry.getByText("Past express budget")).toBeVisible();
    await check(page, "audit-details");
  });
  expect(problems).toEqual([]);
});
