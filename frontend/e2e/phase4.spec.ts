import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { type Browser, type Page, expect, test } from "@playwright/test";
import { SIZES, call, check, criterion, email, password, signIn, watch, words } from "./helpers";

test.skip(!email || !password, "run it with scripts/test-app.sh");
const SHOTS = process.env.E2E_SHOTS ?? "test-results/screens";
const sample = (name: string) => fileURLToPath(new URL(`../../samples/${name}.zip`, import.meta.url));
const FILES = ["phase3/result-1-close-scores", "phase3/result-3-still-far-apart", "phase3/result-4-no-answer", "phase3/library-original", "phase3/partly-copied-30", "phase4/no-source-code"];
const JUSTIFICATION = "I ran through both opinions and the code. Private note: ask the mentor about team size.";
const REASONS = { "Working product": "The budget page works, but the export button does nothing.", "Code quality": "Clear names and small functions, better than both judges say." };

test("accounts, reviews, reports and publishing, with the sample ZIPs", async ({ page, browser }) => {
  test.setTimeout(540_000);
  const problems = watch(page);
  await signIn(page, email, password);
  const nav = async (label: string) => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: label, exact: true }).click();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(label);
  };
  const name = `Review Day ${crypto.randomUUID().slice(0, 4)}`;
  let id = "";

  await test.step("prepare a hackathon", async () => {
    await page.getByRole("button", { name: "New hackathon" }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Problem statement").fill("Build something that helps people in your city.");
    await page.getByRole("checkbox", { name: /I have read this text/ }).check();
    await page.getByRole("button", { name: "Create hackathon" }).click();
    await expect(page.getByText("No rubric yet")).toBeVisible();
    id = new URL(page.url()).pathname.split("/")[2]!;
    await page.getByRole("button", { name: "New version" }).click();
    await page.getByRole("button", { name: "Create draft" }).click();
    await criterion(page, 1, "Working product", "60");
    await criterion(page, 2, "Code quality", "40");
    await page.getByRole("button", { name: "Activate" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Activate" }).click();
    await expect(page.getByText("Active", { exact: true })).toBeVisible();
  });

  const people = {
    reviewer: { name: "Riya Reviewer", email: `riya-${crypto.randomUUID().slice(0, 8)}@example.com`, role: "Reviewer", own: words() },
    viewer: { name: "Vik Viewer", email: `vik-${crypto.randomUUID().slice(0, 8)}@example.com`, role: "Viewer", own: words() },
    outsider: { name: "Omar Outside", email: `omar-${crypto.randomUUID().slice(0, 8)}@example.com`, role: "Reviewer", own: words() },
  };
  const temporary: Record<string, string> = {};

  await test.step("the Admin creates accounts and chooses their hackathons", async () => {
    await page.goto("/");
    await nav("Accounts");
    for (const [key, person] of Object.entries(people)) {
      await page.getByRole("button", { name: "New account" }).click();
      const dialog = page.getByRole("dialog");
      if (key === "reviewer") {
        await dialog.getByRole("button", { name: "Create account" }).click();
        await expect(dialog.getByText("Enter a name.")).toBeVisible();
      }
      await dialog.getByLabel("Name").fill(person.name);
      await dialog.getByLabel("Email").fill(person.email);
      await dialog.getByLabel("Role").selectOption({ label: person.role });
      if (key !== "outsider") await dialog.getByRole("checkbox", { name }).check();
      if (key === "reviewer") await check(page, "account-new", false);
      await dialog.getByRole("button", { name: "Create account" }).click();
      temporary[key] = await dialog.getByTestId("temporary-password").innerText();
      await dialog.getByRole("button", { name: "Done" }).click();
      await expect(page.getByText(person.email)).toBeVisible();
    }
    await expect(page.getByRole("row", { name: /Omar Outside/ })).toContainText("None yet");
    await expect(page.getByRole("row", { name: /Riya Reviewer/ })).toContainText(name);
    await page.getByRole("button", { name: "Change Riya Reviewer" }).click();
    await check(page, "account-change", false);
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  });

  await test.step("upload, close and evaluate with the fake judges", async () => {
    await page.goto(`/h/${id}/setup`);
    await page.getByRole("button", { name: "Open for uploads" }).click();
    await expect(page.getByRole("button", { name: "Close submissions" })).toBeVisible();
    await nav("Upload");
    await page.locator("input[type=file]").setInputFiles(FILES.map(sample));
    await page.getByLabel("Team name for result-3-still-far-apart.zip").fill("Łukasz, 小明 & నవీన్");
    await page.getByRole("button", { name: "Upload 6 projects" }).click();
    await expect(page.getByText(/^6 uploaded/)).toBeVisible({ timeout: 30_000 });
    await nav("Publish");
    await expect(page.getByText("Submissions are not closed.")).toBeVisible();
    await nav("Setup");
    await page.getByRole("button", { name: "Close submissions" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close submissions" }).click();
    await expect(page.getByText(/^Closed/)).toBeVisible();
    await nav("Queue");
    await expect(page.getByText("5 projects are ready.", { exact: false })).toBeVisible({ timeout: 90_000 });
  });

  await test.step("a pair at 41.7% is only information", async () => {
    await nav("Plagiarism");
    await expect(page.getByText("No matching projects")).toBeVisible();
    const similar = page.getByRole("region", { name: "Similar, worth a look" });
    await expect(similar).toContainText("41.7% similar");
    await check(page, "similar-pairs");
    await similar.getByRole("link", { name: /^Compare/ }).click();
    await expect(page.getByText("there is nothing to decide", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: /Save decision/ })).toHaveCount(0);
    await check(page, "similar-compare");
    await nav("Queue");
    await page.getByRole("button", { name: "Start evaluation" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start" }).click();
  });

  const list = async () => (await (await call(page.request, page, "GET", `/hackathons/${id}/submissions`)).json()).items as { id: string; file_name: string; status: string; score: number | null }[];
  const find = async (part: string) => (await list()).find((p) => p.file_name.includes(part))!;
  await expect.poll(async () => (await list()).filter((p) => ["AUTO_FINALISED", "NEEDS_REVIEW"].includes(p.status)).length, { timeout: 150_000 }).toBe(6);
  expect((await list()).filter((p) => p.status === "ON_HOLD")).toEqual([]);
  const far = (await find("still-far-apart")).id;
  const auto = (await find("close-scores")).id;

  const reviewer = await firstSignIn(browser, people.reviewer, temporary.reviewer!);
  const others = [watch(reviewer)];
  await test.step("the Reviewer sees the queue of the assigned hackathon only", async () => {
    await expect(reviewer.getByRole("link", { name: "Accounts" })).toHaveCount(0);
    await reviewer.getByRole("link", { name }).click();
    await expect(reviewer.getByRole("link", { name: "Projects" })).toBeVisible();
    for (const hidden of ["Publish", "Plagiarism", "Accounts", "Setup"]) await expect(reviewer.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
    await reviewer.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Review queue" }).click();
    await expect(reviewer.getByRole("link", { name: "Review Łukasz" })).toBeVisible();
    await reviewer.getByRole("link", { name: "Review Łukasz" }).click();
  });

  await test.step("a reason is needed for each changed mark, one lower and one higher than both judges", async () => {
    const form = reviewer.getByRole("form", { name: "Final marks" });
    const row = (label: string) => form.getByRole("listitem").filter({ has: reviewer.getByLabel(label, { exact: true }) });
    await form.getByText("Judge A", { exact: true }).click();
    const [start, marks] = [{} as Record<string, number>, { "Working product": "20.5", "Code quality": "39.5" }];
    for (const [label, mark] of Object.entries(marks)) {
      const input = form.getByLabel(label, { exact: true });
      const both = (await row(label).locator("p.nums").innerText()).match(/\d+\.\d/g)!.map(Number);
      start[label] = Number(await input.inputValue());
      if (label === "Working product") expect(Number(mark)).toBeLessThan(Math.min(...both));
      else expect(Number(mark)).toBeGreaterThan(Math.max(...both));
      await input.fill(mark);
    }
    await expect(form.getByRole("status")).toContainText("60.0");
    await form.getByLabel("Overall justification").fill(JUSTIFICATION);
    await form.getByRole("button", { name: "Submit review" }).click();
    await expect(form.getByText("Explain this mark.")).toHaveCount(2);
    for (const [label, reason] of Object.entries(REASONS)) await form.getByLabel(`Reason for this mark: ${label}`).fill(reason);
    await check(reviewer, "review-filled", false);
    await form.getByRole("button", { name: "Submit review" }).click();
    await expect(reviewer.getByRole("dialog", { name: "Submit a final score of 60.0?" })).toBeVisible();
    await reviewer.getByRole("dialog").getByRole("button", { name: "Submit review" }).click();
    await expect(reviewer.getByRole("article", { name: /^Review report/ })).toContainText("60.0 of 100");
    await expect(reviewer.getByText("Team version")).toHaveCount(0);
    await check(reviewer, "report-reviewer");
  });

  const save = async (who: Page, kind: "PDF" | "TXT", file: string) => {
    const [download] = await Promise.all([who.waitForEvent("download"), who.getByRole("button", { name: `Download ${kind}` }).click()]);
    await download.saveAs(`${SHOTS}/${file}`);
    return { name: download.suggestedFilename(), data: await readFile(`${SHOTS}/${file}`) };
  };

  await test.step("TXT and PDF downloads", async () => {
    const txt = await save(reviewer, "TXT", "report-full.txt");
    const pdf = await save(reviewer, "PDF", "report-full.pdf");
    expect([txt.name, pdf.name]).toEqual(["Report Łukasz, 小明 & నవీన్.txt", "Report Łukasz, 小明 & నవీన్.pdf"]);
    expect(pdf.data.subarray(0, 5).toString()).toBe("%PDF-");
    const text = txt.data.toString().replace(/\s+/g, " ");
    for (const part of ["60.0 of 100", "Riya Reviewer", JUSTIFICATION]) expect(text).toContain(part);
  });

  await test.step("a second review keeps the first one", async () => {
    await reviewer.getByRole("link", { name: "Back to the project" }).click();
    await reviewer.getByRole("link", { name: "Change the review" }).click();
    await expect(reviewer.getByText(/Riya Reviewer gave a final score of 60.0/)).toBeVisible();
    const form = reviewer.getByRole("form", { name: "Final marks" });
    await form.getByLabel("Working product", { exact: true }).fill("35");
    await form.getByLabel("Overall justification").fill("I tested the export again. It works, so I was too strict before.");
    await form.getByRole("button", { name: "Submit review" }).click();
    await reviewer.getByRole("dialog").getByRole("button", { name: "Submit review" }).click();
    await expect(reviewer.getByRole("article")).toContainText("74.5 of 100");
    await reviewer.getByLabel("Report version").selectOption("1");
    await expect(reviewer.getByRole("article")).toContainText("This report was replaced by a newer version.");
    await expect(reviewer.getByRole("article")).toContainText("60.0 of 100");
    await check(reviewer, "report-old-version");
  });

  await test.step("a Viewer cannot review, or open or download reports", async () => {
    const viewer = await firstSignIn(browser, people.viewer, temporary.viewer!);
    await viewer.getByRole("link", { name }).click();
    await viewer.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Projects" }).click();
    await expect(viewer.getByRole("cell", { name: /Łukasz/ })).toBeVisible();
    await expect(viewer.getByRole("columnheader", { name: "Score" })).toHaveCount(0);
    for (const path of ["reviews", `reviews/${far}`, "publish", "plagiarism"]) {
      await viewer.goto(`/h/${id}/${path}`);
      await expect(viewer.getByText("You do not have access to this page")).toBeVisible();
    }
    await viewer.goto(`/h/${id}/projects/${far}/report`);
    await expect(viewer.getByText("You do not have access to this page")).toBeVisible();
    await check(viewer, "viewer-no-report");
    await viewer.goto("/accounts");
    await expect(viewer.getByText("You do not have access to this page")).toBeVisible();
    for (const file of ["report", "report/pdf", "report/txt", "team-report/pdf", "reviews"]) expect((await call(viewer.request, viewer, "GET", `/hackathons/${id}/submissions/${far}/${file}`)).status()).toBe(403);
    expect((await call(viewer.request, viewer, "POST", `/hackathons/${id}/submissions/${far}/reviews`, {})).status()).toBe(403);
  });

  await test.step("a Reviewer of no hackathon sees nothing", async () => {
    const outsider = await firstSignIn(browser, people.outsider, temporary.outsider!);
    await expect(outsider.getByText("No hackathons yet")).toBeVisible();
    await outsider.goto(`/h/${id}/reviews/${far}`);
    await expect(outsider.getByText("Not found")).toBeVisible();
    for (const file of ["report/pdf", "reviews"]) expect((await call(outsider.request, outsider, "GET", `/hackathons/${id}/submissions/${far}/${file}`)).status()).toBe(404);
  });

  await test.step("the Admin sees both report versions", async () => {
    await page.goto(`/h/${id}/projects/${far}/report`);
    await page.getByText("Team version").click();
    const article = page.getByRole("article", { name: /^Results for/ });
    await expect(article).toContainText("74.5 of 100");
    for (const hidden of ["Riya", "Judge", "too strict before", "marks apart"]) await expect(article).not.toContainText(hidden);
    const txt = await save(page, "TXT", "report-team.txt");
    await save(page, "PDF", "report-team.pdf");
    expect(txt.data.toString()).not.toMatch(/Riya|Judge|too strict before/);
    await page.goto(`/h/${id}/projects/${auto}/report`);
    await expect(page.getByRole("article", { name: /^Score report/ })).toContainText("85.0 of 100");
    await save(page, "PDF", "report-automatic.pdf");
  });

  await test.step("publishing stays blocked until everything is finished", async () => {
    await page.goto(`/h/${id}/publish`);
    const publish = page.getByRole("button", { name: "Publish results" });
    await expect(page.getByText("projects need a review by a person.", { exact: false })).toBeVisible();
    await expect(publish).toBeDisabled();
    await check(page, "publish-blocked");
    await page.getByRole("link", { name: "Open Review queue" }).click();
    await check(page, "review-queue");
    for (;;) {
      const next = (await list()).find((p) => p.status === "NEEDS_REVIEW");
      if (!next) break;
      await page.goto(`/h/${id}/reviews/${next.id}`);
      const form = page.getByRole("form", { name: "Final marks" });
      await expect(form).toBeVisible();
      if (next.file_name.startsWith("no-source")) {
        await expect(page.getByText("The judges were never called", { exact: false })).toBeVisible();
        await check(page, "review-no-judges");
      }
      if (next.file_name.includes("no-answer")) {
        await expect(form.getByText("Judge B", { exact: true })).toHaveCount(0);
        await check(page, "review-one-judge");
      }
      for (const label of Object.keys(REASONS)) {
        await form.getByLabel(label, { exact: true }).fill("0");
        await form.getByLabel(`Reason for this mark: ${label}`).fill("There is nothing to mark here.");
      }
      await form.getByLabel("Overall justification").fill("Checked by hand for this browser test.");
      await form.getByRole("button", { name: "Submit review" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Submit review" }).click();
      await expect(page.getByRole("article")).toContainText("0.0 of 100");
    }
    await page.goto(`/h/${id}/publish`);
    // Only made-up marks are left as a reason, and that one can never go away.
    await expect(page.getByText("They can never be published.", { exact: false })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: /not finished|on hold|review by a person/ })).toHaveCount(0);
    await expect(publish).toBeDisabled();
    expect((await call(page.request, page, "POST", `/hackathons/${id}/publish`, { projects: 6 })).status()).toBe(409);
    await check(page, "publish-test-mode");
  });

  await test.step("every new view at every size, light and dark", async () => {
    const pages = {
      "p4-accounts": "/accounts", "p4-queue": `/h/${id}/reviews`, "p4-done": `/h/${id}/reviews?part=DONE`, "p4-review": `/h/${id}/reviews/${far}`,
      "p4-project": `/h/${id}/projects/${far}`, "p4-report": `/h/${id}/projects/${far}/report`, "p4-team": `/h/${id}/projects/${far}/report?for=team`,
      "p4-publish": `/h/${id}/publish`, "p4-plagiarism": `/h/${id}/plagiarism`,
    };
    for (const colorScheme of ["light", "dark"] as const) {
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme });
        for (const [title, path] of Object.entries(pages)) {
          await page.goto(path);
          await expect(page.locator("h1")).toBeVisible();
          await expect(page.getByRole("status").filter({ hasText: /^Loading/ })).toHaveCount(0);
          await check(page, `${title}-${width}-${colorScheme}`);
        }
      }
    }
  });
  expect(problems).toEqual([]);
  expect(others.flat()).toEqual([]);
});

/** Signs in with the temporary password in a new browser and chooses an own one. */
async function firstSignIn(browser: Browser, person: { email: string; own: string }, temporary: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await signIn(page, person.email, temporary);
  await page.getByLabel("Temporary password").fill(temporary);
  await page.getByLabel("New password", { exact: true }).fill(person.own);
  await page.getByLabel("Repeat new password").fill(person.own);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByRole("heading", { name: "Hackathons" })).toBeVisible();
  return page;
}
