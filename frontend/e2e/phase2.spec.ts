import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";
import { SIZES, call, check, email, password, signIn, watch, words } from "./helpers";

test.skip(!email || !password, "run it with scripts/test-app.sh");
const sample = (name: string) => fileURLToPath(new URL(`../../samples/${name}.zip`, import.meta.url));
const REASON = "They showed us their commits from both days of the event.";

async function criterion(page: Page, index: number, name: string, marks: string) {
  await page.getByRole("button", { name: "Add criterion" }).click();
  const box = page.getByRole("group", { name: `Criterion ${index}` });
  await box.getByLabel("Name").fill(name);
  await box.getByLabel("Marks", { exact: true }).fill(marks);
  await box.getByLabel("What to look at").fill(`How good is the ${name.toLowerCase()}?`);
  for (const level of ["Low", "Medium", "High"]) await box.getByLabel(`${level} marks when`).fill(`${level} level of ${name.toLowerCase()}.`);
}

test("from a new hackathon to separate plagiarism decisions, with the sample ZIPs", async ({ page, browser }) => {
  test.setTimeout(420_000);
  const problems = watch(page);
  const name = `Campus Build Weekend ${crypto.randomUUID().slice(0, 4)}`;
  await signIn(page, email, password);
  const nav = async (label: string) => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: label }).click();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(label);
  };

  await test.step("create a hackathon and a rubric that must total 100", async () => {
    await page.getByRole("button", { name: "New hackathon" }).click();
    await page.getByRole("button", { name: "Create hackathon" }).click();
    await expect(page.getByText("Enter a name.")).toBeVisible();
    await check(page, "create-hackathon", false);
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Problem statement").fill("Build something that helps people in your city.");
    await page.getByRole("button", { name: "Create hackathon" }).click();
    await expect(page.getByText("No rubric yet")).toBeVisible();
    await page.getByRole("button", { name: "New version" }).click();
    await page.getByRole("button", { name: "Create draft" }).click();
    await criterion(page, 1, "Working product", "60");
    await criterion(page, 2, "Code quality", "25");
    await expect(page.getByText("The marks add up to 85. They must total 100.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Activate" })).toBeDisabled();
    await check(page, "rubric-85");
    await page.getByRole("group", { name: "Criterion 2" }).getByLabel("Marks", { exact: true }).fill("40");
    await page.getByRole("button", { name: "Activate" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Activate" }).click();
    await expect(page.getByText("Active", { exact: true })).toBeVisible();
  });
  const id = new URL(page.url()).pathname.split("/")[2]!;

  await test.step("upload five ZIPs together: the unsafe one is rejected, the others go on", async () => {
    await nav("Upload");
    await expect(page.getByText("This hackathon is not open for uploads yet.")).toBeVisible();
    await nav("Setup");
    await page.getByRole("button", { name: "Open for uploads" }).click();
    await expect(page.getByRole("button", { name: "Close submissions" })).toBeVisible();
    await nav("Upload");
    await page.locator("input[type=file]").setInputFiles(["team-river", "unsafe-path", "team-maple", "team-cedar-renamed-copy", "team-birch-exact-duplicate"].map(sample));
    await check(page, "upload-ready");
    await page.getByRole("button", { name: "Upload 5 projects" }).click();
    await expect(page.getByText("4 uploaded, 1 not accepted")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Not accepted. This ZIP contains a file path that points outside its own folder/)).toBeVisible();
  });

  await test.step("the same team uploads twice: the Admin chooses", async () => {
    await page.getByRole("button", { name: "Clear uploaded" }).click();
    await page.locator("input[type=file]").setInputFiles(sample("team-maple"));
    await page.getByRole("button", { name: "Upload 1 project" }).click();
    await expect(page.getByText(/several uploads, so choose which one to keep/)).toBeVisible();
    await nav("Setup");
    await page.getByRole("button", { name: "Close submissions" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close submissions" }).click();
    await expect(page.getByText(/^Closed/)).toBeVisible();
    await nav("Queue");
    await expect(page.getByText("1 team has several uploads. Choose which to keep.")).toBeVisible();
    await check(page, "queue-waiting");
    await nav("Projects");
    await expect(page.getByText("Choose a version").filter({ visible: true }).first()).toBeVisible();
    await page.getByRole("link", { name: "Maple" }).first().click();
    await check(page, "project-choose-version");
    await page.getByRole("button", { name: "Keep version 1" }).click();
    await expect(page.getByText("Kept", { exact: true })).toBeVisible();
    await nav("Queue");
    await expect(page.getByText("Every project is uploaded, packed and checked for copies.")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("3 projects are on hold", { exact: false })).toBeVisible();
  });

  const status = (team: string) => page.getByRole("row").filter({ hasText: team }).filter({ hasNotText: "Not the kept version" });
  await test.step("matching teams are on hold, and each team gets its own decision", async () => {
    await nav("Projects");
    for (const team of ["River", "Cedar", "Birch"]) await expect(status(team)).toContainText("On hold");
    await expect(status("Maple")).toContainText("Queued");
    await nav("Plagiarism");
    await expect(page.getByText("Same files")).toHaveCount(1);
    await expect(page.getByText(/% similar/)).toHaveCount(2);
    await page.getByRole("link", { name: /^Compare .*(Cedar.*River|River.*Cedar)/ }).click();
    await expect(page.getByRole("region", { name: /by Cedar/ })).toBeVisible();
    const river = page.getByRole("region", { name: "Decision for River" });
    const cedar = page.getByRole("region", { name: "Decision for Cedar" });
    await river.getByRole("button", { name: /^Save decision/ }).click();
    await expect(river.getByText("Choose a decision for this team.")).toBeVisible();
    await river.getByLabel("Reason").fill("Too short");
    await expect(river.getByText("Write at least 30 characters.")).toBeVisible();
    await check(page, "compare-errors");
    await river.getByLabel(/^Clear/).check();
    await river.getByLabel("Reason").fill(REASON);
    await river.getByRole("button", { name: /^Save decision/ }).click();
    await expect(river.getByText("Cleared")).toBeVisible();
    await expect(cedar.getByText("On hold")).toBeVisible(); // Not changed by the other decision.
    await cedar.getByLabel(/^Disqualify/).check();
    await cedar.getByLabel("Reason").fill("This is the River project with new names, and they had no commits.");
    await cedar.getByRole("button", { name: /^Save decision/ }).click();
    await expect(cedar.getByText("Disqualified").first()).toBeVisible();
    await nav("Projects");
    await expect(status("River")).toContainText("Queued");
    await expect(status("Cedar")).toContainText("Disqualified");
    await expect(status("Birch")).toContainText("On hold");
  });

  await test.step("a Viewer sees no hold, no reason and no Admin page", async () => {
    const viewer = `viewer-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const [temporary, own] = [words(), words()];
    const made = await (await call(page.request, page, "POST", "/users", { name: "Temporary viewer", email: viewer, role: "VIEWER", temporary_password: temporary })).json();
    expect((await call(page.request, page, "PUT", `/hackathons/${id}/members/${made.id}`)).status()).toBe(204);
    const other = await (await browser.newContext()).newPage();
    await signIn(other, viewer, temporary);
    await other.getByLabel("Temporary password").fill(temporary);
    await other.getByLabel("New password", { exact: true }).fill(own);
    await other.getByLabel("Repeat new password").fill(own);
    await other.getByRole("button", { name: "Save password" }).click();
    const reply = other.waitForResponse((r) => r.url().includes("/submissions?"));
    await other.getByRole("link", { name: new RegExp(name) }).click();
    const text = await (await reply).text();
    expect(text).toContain("Birch");
    expect(text).not.toMatch(/HOLD|flags|problem|file_name|is_kept/);
    await expect(other.getByRole("row").filter({ hasText: "Birch" })).toContainText("Queued");
    await expect(other.getByRole("link", { name: "Plagiarism" })).toHaveCount(0);
    await check(other, "projects-viewer");
    await other.goto(`/h/${id}/plagiarism`);
    await expect(other.getByText("You do not have access to this page")).toBeVisible();
    await other.goto(`/h/${id}/rubric`);
    await expect(other.getByText("60 marks")).toBeVisible();
    await check(other, "rubric-viewer");
    await other.context().close();
  });

  await test.step("every page at every size, light and dark", async () => {
    const list = await (await call(page.request, page, "GET", `/hackathons/${id}/submissions?search=river`)).json();
    const { matches } = await (await call(page.request, page, "GET", `/hackathons/${id}/plagiarism`)).json();
    const pages = { hackathons: "/", projects: `/h/${id}/projects`, project: `/h/${id}/projects/${list.items[0].id}`, plagiarism: `/h/${id}/plagiarism`, compare: `/h/${id}/plagiarism/${matches.find((m: { reason: string }) => m.reason === "PLAGIARISM").id}`, queue: `/h/${id}/queue`, rubric: `/h/${id}/rubric`, setup: `/h/${id}/setup`, upload: `/h/${id}/upload` };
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
});
