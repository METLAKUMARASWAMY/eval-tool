import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";
import { SIZES, call, check, criterion, email, password, signIn, watch, words } from "./helpers";

test.skip(!email || !password, "run it with scripts/test-app.sh");
const sample = (name: string) => fileURLToPath(new URL(`../../samples/${name}`, import.meta.url));
const REASON = "The organisers corrected a mistake in the task.";
const CONFIRM = { name: /I have read this text/ };

test("a problem statement from files, starter code and a change after the start", async ({ page, browser }) => {
  test.setTimeout(420_000);
  const problems = watch(page);
  await signIn(page, email, password);
  const nav = async (label: string) => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: label, exact: true }).click();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(label);
  };
  const name = `City Helper ${crypto.randomUUID().slice(0, 4)}`;
  const box = page.getByLabel("Problem statement");
  const input = page.getByRole("dialog").locator("input[type=file]");

  await test.step("several files, a fake one, and the length", async () => {
    await page.getByRole("button", { name: "New hackathon" }).click();
    await page.getByLabel("Name").fill(name);
    await input.setInputFiles([sample("problem/statement.pdf"), sample("problem/rules.docx"), sample("problem/contact.txt"), sample("problem/places.csv")]);
    await input.setInputFiles({ name: "photo.pdf", mimeType: "application/pdf", buffer: Buffer.from("\x89PNG not a pdf", "latin1") });
    await expect(page.getByText("Text read")).toHaveCount(4, { timeout: 60_000 });
    await expect(page.getByText("This is not a PDF file, even if its name ends in .pdf.")).toBeVisible();
    await page.getByRole("button", { name: "Remove photo.pdf" }).click();
    // The box filled itself, and the Preview is open. Nobody has tried to save, so there is no error.
    await expect(page.getByText("Text added from 4 files. Please check it.")).toBeVisible();
    await expect(page.getByText(/Type the problem statement/)).toHaveCount(0);
    const preview = page.getByRole("dialog").getByRole("group", { name: "Preview" });
    await expect(page.getByRole("radio", { name: "Preview" })).toBeChecked();
    await expect(preview.getByRole("heading", { name: "City Helper Challenge" })).toBeVisible();
    await expect(preview.getByText("120 rows, 9 columns. Showing the first 5 of 120 rows")).toBeVisible();
    await expect(page.getByText("This text seems to contain 1 email address and 1 phone number.")).toBeVisible();

    const rows = preview.getByRole("group", { name: "Rows of places.csv" });
    await expect(rows.getByRole("columnheader").first()).toHaveText("Row");
    await expect(rows.getByText("empty").first()).toBeVisible();
    await expect(rows.getByRole("cell", { name: "18.01" })).toHaveCSS("text-align", "right");
    await preview.getByText("Columns (9)").click();
    await expect(preview.getByRole("group", { name: "Columns of places.csv" }).getByRole("row", { name: /^opened/ })).toHaveText(/opened\s*date\s*40\s*2011-02-15/);
    for (const colorScheme of ["light", "dark"] as const) {
      // The page is open already, so switch it as the button in the top bar does.
      await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), colorScheme === "dark");
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await rows.scrollIntoViewIfNeeded();
        // Only the table moves sideways. The header stays when it is scrolled down.
        if (width === 390) expect(await rows.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
        await check(page, `problem-csv-${width}-${colorScheme}`, false);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
    const choice = page.getByRole("combobox", { name: "Rows for the judges from places.csv" });
    await choice.selectOption("20");
    await expect(preview.getByText("Showing the first 20 of 120 rows", { exact: false })).toBeVisible();
    const header = rows.getByRole("columnheader", { name: "name" });
    await rows.evaluate((e) => e.scrollTo(0, 300));
    expect(Math.abs((await header.boundingBox())!.y - (await rows.boundingBox())!.y)).toBeLessThan(3);
    await choice.selectOption("0");
    await expect(preview.getByText("Showing 0 of 120 rows", { exact: false })).toBeVisible();

    // The box follows the ticks and the order.
    await page.getByRole("checkbox", { name: /places.csv/ }).uncheck();
    await page.getByRole("button", { name: "Move contact.txt up" }).click();
    await page.getByText("Edit text", { exact: true }).click();
    let text = await box.inputValue();
    for (const part of ["# statement.pdf\n\n## City Helper Challenge", "- Show places on a map", "Working product | It runs from start to finish | 60", "1. Choose one city.\n2. Tell the mentor its name.", "| Final ZIP | Sunday, 15:00 |"]) expect(text).toContain(part);
    expect(text).not.toContain("places.csv");
    expect(text.indexOf("# contact.txt")).toBeLessThan(text.indexOf("# rules.docx"));

    // After an edit it asks, and changes nothing by itself.
    await box.fill(`Welcome to the event.\n\n${text}`);
    await page.getByRole("checkbox", { name: /places.csv/ }).check();
    await expect(page.getByText("The box already has your own text.")).toBeVisible();
    expect(await box.inputValue()).toBe(`Welcome to the event.\n\n${text}`);
    await check(page, "problem-add-or-replace", false);
    await page.getByRole("button", { name: "Add below" }).click();
    await page.getByText("Edit text", { exact: true }).click();
    text = await box.inputValue();
    expect(text).toMatch(/^Welcome to the event\./);
    expect(text).toContain("CSV data: 120 rows and 9 columns. No rows are shown.");
    await expect(page.getByText(/^\d+ of 8,000 tokens/)).toBeVisible();
    await page.getByRole("button", { name: "Create hackathon" }).click();
    await expect(page.getByText("Read the text and confirm it.")).toBeVisible();
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await check(page, `problem-form-${width}`, false);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step("a ZIP with a statement, a logo and starter code", async () => {
    for (const file of ["statement.pdf", "rules.docx", "contact.txt", "places.csv"]) await page.getByRole("button", { name: `Remove ${file}` }).click();
    await input.setInputFiles(sample("problem/statement-with-starter.zip"));
    await expect(page.getByText("2 documents found")).toBeVisible({ timeout: 60_000 });
    await page.getByText("2 files not used").click();
    await expect(page.getByText("Pictures and media are not used")).toBeVisible();
    await expect(page.getByText("Datasets are not used")).toBeVisible();
    await page.getByRole("checkbox", { name: /Use as starter code/ }).check();
    await page.getByRole("button", { name: "Move statement.pdf up" }).click();
    await page.getByRole("button", { name: "Replace the text" }).click();
    await page.getByText("Edit text", { exact: true }).click();
    expect(await box.inputValue()).toMatch(/^# statement\.pdf/);
    await page.getByRole("checkbox", CONFIRM).check();
    await check(page, "problem-zip", false);
    await page.getByRole("button", { name: "Create hackathon" }).click();
    await expect(page.getByText("No rubric yet")).toBeVisible();
  });
  const id = new URL(page.url()).pathname.split("/")[2]!;
  const get = async (path: string) => (await call(page.request, page, "GET", `/hackathons/${id}${path}`)).json();

  await test.step("two teams that used the starter code are not flagged", async () => {
    await page.getByRole("button", { name: "New version" }).click();
    await page.getByRole("button", { name: "Create draft" }).click();
    await criterion(page, 1, "Working product", "60");
    await criterion(page, 2, "Code quality", "40");
    await page.getByRole("button", { name: "Activate" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Activate" }).click();
    await expect(page.getByText("Active", { exact: true })).toBeVisible();
    await nav("Setup");
    await expect(page.getByRole("region", { name: "Starter code" }).getByText("Ready")).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Open for uploads" }).click();
    await expect(page.getByRole("button", { name: "Close submissions" })).toBeVisible();
    await nav("Upload");
    await page.locator("input[type=file]").setInputFiles([sample("problem/team-north.zip"), sample("problem/team-south.zip")]);
    await page.getByRole("button", { name: "Upload 2 projects" }).click();
    await expect(page.getByText(/^2 uploaded/)).toBeVisible({ timeout: 30_000 });
    await nav("Setup");
    await page.getByRole("button", { name: "Close submissions" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close submissions" }).click();
    await expect(page.getByText(/^Closed/)).toBeVisible();
    await nav("Plagiarism");
    await expect(page.getByText("No matching projects")).toBeVisible({ timeout: 90_000 });
  });

  await test.step("without the starter code they match, with it they are released again", async () => {
    await nav("Setup");
    await page.getByRole("region", { name: "Starter code" }).getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("dialog", { name: "Compare all projects again?" })).toBeVisible();
    await check(page, "problem-starter-again", false);
    await page.getByRole("button", { name: "Remove starter code" }).click();
    await expect.poll(async () => (await get("/results")).items.map((r: { status: string }) => r.status), { timeout: 60_000 }).toEqual(["ON_HOLD", "ON_HOLD"]);
    const panel = page.getByRole("region", { name: "Problem statement" });
    await panel.locator("input[type=file]").setInputFiles(sample("problem/statement-with-starter.zip"));
    await panel.getByRole("checkbox", { name: /Use as starter code/ }).check({ timeout: 60_000 });
    await panel.getByRole("checkbox", CONFIRM).check();
    await panel.getByRole("button", { name: "Save problem statement" }).click();
    // New starter code compares all projects again, so the app asks first and changes nothing before the answer.
    const again = page.getByRole("dialog", { name: "Compare all projects again?" });
    await expect(again).toBeVisible();
    await check(page, "problem-starter-from-zip", false);
    expect((await get("/setup")).starter_state).toBe("NONE");
    await again.getByRole("button", { name: "Use this starter code" }).click();
    await expect(again).toHaveCount(0);
    await expect.poll(async () => (await get("/results")).items.map((r: { status: string }) => r.status), { timeout: 60_000 }).toEqual(["QUEUED", "QUEUED"]);
  });

  await test.step("a change after the start evaluates all projects again", async () => {
    await nav("Queue");
    await page.getByRole("button", { name: "Start evaluation" }).click({ timeout: 60_000 });
    await page.getByRole("dialog").getByRole("button", { name: "Start" }).click();
    const scores = () => expect.poll(async () => (await get("/results")).items.map((r: { score: number }) => r.score), { timeout: 90_000 }).toEqual([85, 85]);
    await scores();
    await nav("Problem statement");
    await page.getByRole("link", { name: "Change" }).click();
    const panel = page.getByRole("region", { name: "Problem statement" });
    await panel.getByText("Edit text", { exact: true }).click();
    const field = panel.getByRole("textbox", { name: "Problem statement" });
    await field.fill(`${await field.inputValue()}\n\n## New\n\nThe app must also work offline.`);
    await panel.getByRole("checkbox", CONFIRM).check();
    await expect(panel.getByText(/it becomes version 2, and 2 projects are evaluated again/)).toBeVisible();
    await panel.getByRole("button", { name: "Save problem statement" }).click();
    const dialog = page.getByRole("dialog", { name: "Evaluate all projects again?" });
    await expect(dialog).toContainText("If all need round 2");
    await dialog.getByRole("textbox").fill(REASON);
    await check(page, "problem-evaluate-again", false);
    await dialog.getByRole("button", { name: "Save and evaluate 2 projects again" }).click();
    await expect(dialog).toHaveCount(0);
    expect((await get("/problem")).version).toBe(2);
    await scores();
  });

  const member = async (role: string): Promise<Page> => {
    const [own, temporary, address] = [words(), words(), `${role.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}@example.com`];
    const { id: user } = await (await call(page.request, page, "POST", "/users", { name: `Some ${role}`, email: address, role, temporary_password: temporary })).json();
    await call(page.request, page, "PUT", `/hackathons/${id}/members/${user}`);
    const other = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await signIn(other, address, temporary);
    await other.getByLabel("Temporary password").fill(temporary);
    await other.getByLabel("New password", { exact: true }).fill(own);
    await other.getByLabel("Repeat new password").fill(own);
    await other.getByRole("button", { name: "Save password" }).click();
    await other.getByRole("link", { name }).click();
    await other.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Problem statement" }).click();
    return other;
  };

  await test.step("members see the text and files, and only Reviewers see the starter code", async () => {
    const viewer = await member("VIEWER");
    await expect(viewer.getByRole("region", { name: "Text of the problem statement" })).toContainText("must also work offline");
    await viewer.getByRole("button", { name: "Preview docs/rules.docx" }).click();
    await expect(viewer.getByRole("region", { name: "Text of docs/rules.docx" })).toContainText("Choose one city.");
    const [file] = await Promise.all([viewer.waitForEvent("download"), viewer.getByRole("button", { name: "Download docs/statement.pdf" }).click()]);
    expect(file.suggestedFilename()).toBe("statement.pdf");
    await expect(viewer.getByRole("region", { name: "Starter code" })).toHaveCount(0);
    await expect(viewer.getByRole("link", { name: "Change" })).toHaveCount(0);
    expect((await call(viewer.request, viewer, "GET", `/hackathons/${id}/starter`)).status()).toBe(403);
    await check(viewer, "problem-viewer");
    const reviewer = await member("REVIEWER");
    await reviewer.getByRole("button", { name: "Show code" }).click();
    await expect(reviewer.getByRole("region", { name: "Contents of the starter code" })).toContainText("register_map");
    await expect(reviewer.getByText("Earlier versions")).toBeVisible();
    await check(reviewer, "problem-reviewer");
  });

  await test.step("the new pages at every size, light and dark", async () => {
    for (const colorScheme of ["light", "dark"] as const) {
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme });
        for (const [title, path] of Object.entries({ "problem-page": "problem", "problem-setup": "setup" })) {
          await page.goto(`/h/${id}/${path}`);
          await expect(page.locator("h1")).toBeVisible();
          await expect(page.getByRole("status").filter({ hasText: /^Loading/ })).toHaveCount(0);
          await check(page, `${title}-${width}-${colorScheme}`);
        }
      }
    }
  });
  expect(problems).toEqual([]);
});
