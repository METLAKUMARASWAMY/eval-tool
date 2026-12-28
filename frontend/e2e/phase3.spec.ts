import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { SIZES, call, check, criterion, email, password, signIn, watch } from "./helpers";

test.skip(!email || !password, "run it with scripts/test-app.sh");
const RESULTS = ["1-close-scores", "2-second-round", "3-still-far-apart", "4-no-answer", "5-wrong-evidence", "6-injection"];
const FILES = [...RESULTS.map((n) => `result-${n}`), "library-original", "partly-copied-70"];
const REASON = "The mentor asked for more weight on code quality.";

test("both fake judges, all kinds of results and a rubric change, with the sample ZIPs", async ({ page }) => {
  test.setTimeout(420_000);
  const problems = watch(page);
  await signIn(page, email, password);
  const nav = async (label: string) => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: label, exact: true }).click();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(label);
  };
  await page.getByRole("button", { name: "New hackathon" }).click();
  await page.getByLabel("Name").fill(`Judging Day ${crypto.randomUUID().slice(0, 4)}`);
  await page.getByLabel("Problem statement").fill("Build something that helps people in your city.");
  await page.getByRole("checkbox", { name: /I have read this text/ }).check();
  await page.getByRole("button", { name: "Create hackathon" }).click();
  await expect(page.getByText("No rubric yet")).toBeVisible();
  const id = new URL(page.url()).pathname.split("/")[2]!;
  const rubric = async (marks: [string, string][]) => {
    await page.getByRole("button", { name: "New version" }).click();
    await page.getByRole("button", { name: "Create draft" }).click();
    for (const [index, [name, value]] of marks.entries()) await criterion(page, index + 1, name, value);
    await page.getByRole("button", { name: "Activate" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Activate" }).click();
  };

  await test.step("prepare eight projects", async () => {
    await rubric([["Working product", "60"], ["Code quality", "40"]]);
    await expect(page.getByText("Active", { exact: true })).toBeVisible();
    await nav("Setup");
    await page.getByRole("button", { name: "Open for uploads" }).click();
    await expect(page.getByRole("button", { name: "Close submissions" })).toBeVisible();
    await nav("Upload");
    await page.locator("input[type=file]").setInputFiles(FILES.map((f) => fileURLToPath(new URL(`../../samples/phase3/${f}.zip`, import.meta.url))));
    await page.getByRole("button", { name: "Upload 8 projects" }).click();
    await expect(page.getByText(/^8 uploaded/)).toBeVisible({ timeout: 30_000 });
    await nav("Queue");
    await expect(page.getByRole("button", { name: "Start evaluation" })).toBeDisabled();
    await nav("Setup");
    await page.getByRole("button", { name: "Close submissions" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close submissions" }).click();
    await expect(page.getByText(/^Closed/)).toBeVisible();
  });

  await test.step("nothing starts before the Admin has seen the cost", async () => {
    await nav("Queue");
    await expect(page.getByText("6 projects are ready.", { exact: false })).toBeVisible({ timeout: 90_000 });
    await check(page, "evaluation-ready");
    await page.getByRole("button", { name: "Start evaluation" }).click();
    await expect(page.getByRole("dialog")).toContainText("If all need round 2");
    await check(page, "evaluation-start", false);
    await page.getByRole("dialog").getByRole("textbox").fill("0.01");
    await page.getByRole("dialog").getByRole("button", { name: "Start" }).click();
    await expect(page.getByText("The evaluation has stopped.")).toBeVisible({ timeout: 60_000 });
    await check(page, "evaluation-budget");
    await page.getByRole("button", { name: "Change budget" }).click();
    await page.getByRole("dialog").getByRole("textbox").fill("5");
    await page.getByRole("dialog").getByRole("button", { name: "Save budget" }).click();
    await expect(page.getByText("The evaluation has stopped.")).toHaveCount(0);
    await check(page, "evaluation-running");
  });

  const list = async () => (await (await call(page.request, page, "GET", `/hackathons/${id}/submissions`)).json()).items as { id: string; file_name: string; status: string; score: number | null }[];
  const finished = () => expect.poll(async () => (await list()).filter((p) => ["AUTO_FINALISED", "NEEDS_REVIEW"].includes(p.status)).length, { timeout: 150_000 }).toBe(6);
  const expected = Object.fromEntries([
    ["1-close-scores", "AUTO_FINALISED 85"], ["2-second-round", "AUTO_FINALISED 83"], ["3-still-far-apart", "NEEDS_REVIEW null"],
    ["4-no-answer", "NEEDS_REVIEW null"], ["5-wrong-evidence", "NEEDS_REVIEW null"], ["6-injection", "NEEDS_REVIEW null"],
  ].map(([name, value]) => [`result-${name}.zip`, value]).concat([["library-original.zip", "ON_HOLD null"], ["partly-copied-70.zip", "ON_HOLD null"]]));
  const outcome = async () => Object.fromEntries((await list()).map((p) => [p.file_name, `${p.status} ${p.score}`]));
  let projects: Awaited<ReturnType<typeof list>> = [];
  const open = async (name: string) => {
    await page.goto(`/h/${id}/projects/${projects.find((p) => p.file_name === `result-${name}.zip`)!.id}`);
    await expect(page.getByRole("region", { name: "Evaluation" })).toBeVisible();
  };

  await test.step("every kind of result", async () => {
    await finished();
    expect(await outcome()).toEqual(expected);
    projects = await list();
    await open("2-second-round");
    const panel = page.getByRole("region", { name: "Evaluation" });
    await expect(panel).toContainText("83.0");
    await expect(panel).toContainText("the higher score of round 2 counts");
    await page.getByText("Round 1", { exact: true }).click();
    await expect(page.locator("dl").filter({ hasText: "Gap" })).toContainText("7.0");
    await open("3-still-far-apart");
    await expect(panel).toContainText("more than 5 marks apart in the last round");
    await open("4-no-answer");
    await expect(page.getByText("No usable answer")).toBeVisible();
    await open("5-wrong-evidence");
    await expect(page.getByText("Not confirmed", { exact: false }).first()).toBeVisible();
    await open("6-injection");
    await expect(panel).toContainText("may try to influence the judges");
  });

  await test.step("the cited code opens at the right line", async () => {
    await open("1-close-scores");
    const link = page.getByRole("button", { name: /^server\.js:\d+$/ }).first();
    const line = (await link.innerText()).split(":")[1]!;
    await link.click();
    await expect(page.getByRole("region", { name: "Contents of server.js" }).locator("[aria-current=location]")).toContainText(line);
    await check(page, "evaluation-code");
    await page.getByRole("button", { name: "Back to judges" }).click();
    await expect(link).toBeFocused();
  });

  await test.step("every new view at every size, light and dark", async () => {
    const pages = { "p3-projects": `/h/${id}/projects`, "p3-queue": `/h/${id}/queue`, ...Object.fromEntries(RESULTS.map((n) => [`p3-${n}`, `/h/${id}/projects/${projects.find((p) => p.file_name === `result-${n}.zip`)!.id}`])) };
    for (const colorScheme of ["light", "dark"] as const) {
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme });
        for (const [title, path] of Object.entries(pages)) {
          await page.goto(path);
          await expect(page.locator("h1")).toBeVisible();
          if (/p3-\d/.test(title)) await expect(page.getByRole("region", { name: "Evaluation" })).toBeVisible();
          await expect(page.getByRole("status").filter({ hasText: /^Loading/ })).toHaveCount(0);
          await check(page, `${title}-${width}-${colorScheme}`);
        }
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
  });

  await test.step("a new rubric needs a reason and evaluates everything again", async () => {
    await page.goto(`/h/${id}/rubric`);
    await rubric([["Working product", "30"], ["Code quality", "70"]]);
    const again = page.getByRole("button", { name: "Activate and evaluate 6 projects again" });
    await expect(again).toBeDisabled();
    await page.getByRole("dialog").getByRole("textbox").fill(REASON);
    await check(page, "rubric-again", false);
    await again.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await finished();
    expect(await outcome()).toEqual(expected);
    await open("1-close-scores");
    await expect(page.getByText("Marked with rubric version 2")).toBeVisible();
    await page.getByText("Earlier results that no longer count").click();
    await expect(page.getByText(/Rubric version 1, round 1: judge A 82.0, judge B 85.0/)).toBeVisible();
    await check(page, "evaluation-superseded");
  });
  expect(problems).toEqual([]);
});
