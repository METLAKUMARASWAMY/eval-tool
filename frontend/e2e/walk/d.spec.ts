import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { test } from "@playwright/test";
import { type Hack, Person, actual, admin, close, db, evaluated, expect, expected, hackathon, idle, inside, one, proof, requests, sample, send, shot, statuses } from "./walk";
import { type Entry, project, zip } from "./zip";

let boss: Person;
test.beforeAll(async ({ browser }) => { boss = await admin(browser); });
const FILES = process.env.WALK_FILES!;
const stored = () => Number(inside("api", ["sh", "-c", "find /data/uploads -type f 2>/dev/null | wc -l"]).trim());
const packed = (id: string) => one<{ text: string; sha: string; details: { removed: { path: string; reason: string }[]; files: { path: string; core: boolean }[]; secrets: { path: string; line: number; type: string }[] } }>(`SELECT text, text_sha256 sha, details FROM packed_files WHERE submission_id = '${id}'`);
const single = async (h: Hack, team: string, data: Buffer) => { const { [team]: id } = await send(boss, h, { [team]: data }); await idle(h); return id!; };

/** ZIPs that must be refused. The largest one is written once. */
function bad(): Record<string, Buffer | string> {
  const huge = `${FILES}/too-large.zip`;
  if (!existsSync(huge)) writeFileSync(huge, zip([{ name: "big.bin", data: randomBytes(101 * 1048576), stored: true }]));
  const good = project("good");
  return {
    "zip bomb": zip({ "main.py": "x = 1", "zeros.py": Buffer.alloc(60_000_000) }), "path ../": zip({ "../../evil.py": "x" }), "absolute path": zip({ "/etc/evil.py": "x" }), "Windows path": zip({ "C:\\evil.py": "x" }),
    "too many files": zip(Array.from({ length: 20_001 }, (_, i) => ({ name: `f${i}.py`, data: "x", stored: true }))), "too large": huge, damaged: good.subarray(0, good.length - 60), "not a ZIP": Buffer.from("hello, this is text"), empty: Buffer.alloc(0),
  };
}

test("D1 Many ZIPs at once, each with a result, and a bad one does not stop the others", async () => {
  expected("12 good projects and 2 bad files together. 12 accepted and 2 refused with a reason. The screen, the API and the database agree.");
  const { page } = boss;
  const h = await hackathon(boss, "D1");
  const buffer = (name: string, data: Buffer) => ({ name: `${name}.zip`, mimeType: "application/zip", buffer: data });
  const good = Array.from({ length: 12 }, (_, i) => `team-${String.fromCharCode(97 + i)}`);
  await page.goto(`/h/${h.id}/upload`);
  await page.locator("input[type=file]").setInputFiles([...good.slice(0, 5).map((n) => buffer(n, project(n.replace("-", "")))), buffer("evil", zip({ "../x.py": "x" })), ...good.slice(5).map((n) => buffer(n, project(n.replace("-", "")))), buffer("text", Buffer.from("no zip"))]);
  await page.getByRole("button", { name: "Upload 14 projects" }).click();
  await expect(page.getByText("12 uploaded, 2 not accepted")).toBeVisible({ timeout: 60_000 });
  await shot(page, "D1-upload", true);
  await idle(h);
  expect((await boss.json(`${h.base}/submissions?page_size=100`)).total).toBe(12);
  expect(Object.values(statuses(h))).toEqual(Array(12).fill("PACKED"));
  expect(one<{ n: number }>(`SELECT count(*) n FROM audit_log WHERE action = 'UPLOAD_REJECTED' AND hackathon_id = '${h.id}'`).n).toBe(2);
  actual("12 uploaded, 2 not accepted. 12 rows, all packed. 2 refusals in the audit log.");
});

test("D2 Dangerous and broken ZIPs are refused, links are skipped, inner ZIPs stay closed", async () => {
  expected("Nine kinds refused with a clear message, no row and no file kept. A symlink is skipped, a ZIP inside the ZIP is not opened, and both are listed.");
  const h = await hackathon(boss, "D2");
  const before = stored();
  const seen: string[] = [];
  for (const [kind, data] of Object.entries(bad())) {
    const reply = await boss.upload(h.id, kind, data);
    expect([413, 422], `${kind}: ${reply.status()}`).toContain(reply.status());
    if (kind === "too large") {
      // The web server refuses it before the app sees it, so look at what the person reads.
      await boss.page.goto(`/h/${h.id}/upload`);
      await boss.page.locator("input[type=file]").setInputFiles(data as string);
      await boss.page.getByRole("button", { name: "Upload 1 project" }).click();
      await expect(boss.page.getByText("Not accepted. This file is larger than 100 MB.")).toBeVisible({ timeout: 60_000 });
      await shot(boss.page, "D2-too-large");
      seen.push(`${kind}: ${reply.status()}, on the screen "This file is larger than 100 MB."`);
      continue;
    }
    const { error } = await reply.json();
    expect(error.message.length).toBeGreaterThan(15);
    seen.push(`${kind}: ${reply.status()} ${error.message}`);
  }
  expect(stored()).toBe(before);
  expect(Object.keys(statuses(h))).toEqual([]);
  const entries: Entry[] = [{ name: "main.py", data: "def run():\n    return 1\n" }, { name: "secret.txt", data: "/etc/passwd", mode: 0o120777 }, { name: "inner.zip", data: zip({ "hidden.py": "HIDDEN_INSIDE = 1" }) }];
  const id = await single(h, "Links", zip(entries));
  const { text, details } = packed(id);
  expect(text).not.toMatch(/root:|HIDDEN_INSIDE|etc\/passwd/);
  expect(Object.fromEntries(details.removed.map((r) => [r.path, r.reason]))).toEqual({ "secret.txt": "link_or_special_file", "inner.zip": "nested_archive_not_opened" });
  await boss.page.goto(`/h/${h.id}/projects/${id}`);
  await expect(boss.page.getByText("Link, not a real file")).toBeAttached();
  await expect(boss.page.getByText("Archive inside the ZIP, not opened")).toBeAttached();
  actual(seen.join(" | "));
  proof("test_uploads: unsafe_zip_is_rejected_and_nothing_is_kept, a_zip_that_lies_about_its_size_is_stopped");
});

test("D3 An empty ZIP and one without source code go to a person, without a request to a judge", async () => {
  expected("Needs review with UNSUPPORTED_SUBMISSION and 0 requests, while a normal project beside them is evaluated.");
  const h = await hackathon(boss, "D3");
  const ids = await evaluated(boss, h, { Empty: zip({}), Words: zip({ "README.md": "# Only words" }), Good: project("good", "A=82 B=85") });
  expect(statuses(h)).toEqual({ Empty: "NEEDS_REVIEW", Good: "AUTO_FINALISED", Words: "NEEDS_REVIEW" });
  for (const team of ["Empty", "Words"]) {
    expect(one<{ n: number }>(`SELECT count(*) n FROM llm_usage WHERE submission_id = '${ids[team]}'`).n).toBe(0);
    expect((await boss.json(`${h.base}/submissions/${ids[team]}`)).flags).toEqual(["UNSUPPORTED_SUBMISSION"]);
  }
  expect(requests(h)).toBe(2);
  await boss.page.goto(`/h/${h.id}/projects/${ids.Empty}`);
  await expect(boss.page.getByText("Needs review").first()).toBeVisible();
  await shot(boss.page, "D3-empty", true);
  actual("Both wait for a person with 0 requests. The good project used 2.");
  proof("test_judging: no_source_code_goes_to_review_without_a_call");
});

test("D4 Libraries, build output and binaries are left out and listed with the reason", async () => {
  expected("Nothing of the junk is in the packed text. Each file is listed with its reason, on the screen, in the API and in the database.");
  const h = await hackathon(boss, "D4");
  const junk = { "node_modules/x/index.js": "JUNKLIB", "dist/app.js": "JUNKDIST", "build/out.py": "JUNKBUILD", ".git/config": "JUNKGIT", "__pycache__/a.pyc": "JUNKPYC", "package-lock.json": "JUNKLOCK", "app.min.js": "JUNKMIN", "logo.png": Buffer.from("\x89PNG JUNKPNG", "latin1"), "huge.py": `JUNKHUGE = "${randomBytes(600_000).toString("hex")}"` };
  const id = await single(h, "Junk", project("clean", "", junk));
  const { text, details } = packed(id);
  expect(text).not.toContain("JUNK");
  expect(details.removed.map((r) => r.path).sort()).toEqual(Object.keys(junk).sort());
  const shown = (await boss.json(`${h.base}/submissions/${id}`)).details.removed;
  expect(shown).toEqual(details.removed);
  const { page } = boss;
  await page.goto(`/h/${h.id}/projects/${id}`);
  await page.getByText("9 files left out").click();
  for (const path of Object.keys(junk)) await expect(page.getByText(path, { exact: true }).first()).toBeVisible();
  await shot(page, "D4-left-out", true);
  actual(details.removed.map((r) => `${r.path}: ${r.reason}`).join(", "));
});

test("D5 Secrets and .env content never reach the packed text", async () => {
  expected("None of the made-up secrets is in the packed text, the API reply, the stored details or the request to a judge. Their places are listed without the value.");
  const h = await hackathon(boss, "D5");
  // Made up here at run time, so no real or fixed key is in the code.
  const word = () => randomBytes(24).toString("hex");
  const s = { env: word(), aws: `AKIA${randomBytes(12).toString("hex").toUpperCase().slice(0, 16)}`, api: word(), db: word(), pem: word() };
  const id = await single(h, "Secrets", project("secret", "A=82 B=85", {
    ".env": `TOKEN=${s.env}\n`, "config/.env.local": `TOKEN=${s.env}\n`, ".env.example": `API_KEY=${s.env}\n`, "id_rsa": s.pem,
    "settings.py": `AWS_ACCESS_KEY_ID = "${s.aws}"\nAPI_KEY = "${s.api}"\nDATABASE_URL = "postgres://app:${s.db}@db/app"\n`, "key.py": `KEY = """-----BEGIN RSA PRIVATE KEY-----\n${s.pem}\n-----END RSA PRIVATE KEY-----"""\n`,
  }));
  const whole = JSON.stringify(packed(id)) + (await (await boss.api("GET", `${h.base}/submissions/${id}/packed`)).text()) + JSON.stringify(await boss.json(`${h.base}/submissions/${id}`));
  for (const [name, value] of Object.entries(s)) expect(whole.includes(value), name).toBe(false);
  const found = packed(id).details.secrets;
  expect(new Set(found.map((f) => f.path))).toEqual(new Set(["settings.py", "key.py"]));
  expect(packed(id).text).toContain("[REDACTED_SECRET]");
  actual(`5 secrets not found anywhere. Listed places: ${found.map((f) => `${f.path}:${f.line} ${f.type}`).join(", ")}.`);
  proof("test_worker: packer_removes_what_a_judge_must_not_get");
});

test("D6 The same ZIP always gives the same hash, and line numbers match the files", async () => {
  expected("Two uploads in two hackathons have the same packed hash and text. Every numbered line is the same line of the original file.");
  const source = Array.from({ length: 37 }, (_, i) => (i % 5 === 4 ? "" : `value_${i} = compute(${i})  # line ${i + 1}`)).join("\n");
  const data = project("steady", "", { "src/lines.py": source });
  const ids: string[] = [];
  for (const n of [1, 2]) ids.push(await single(await hackathon(boss, `D6 ${n}`), `Team ${n}`, data));
  const [a, b] = ids.map(packed);
  expect(a!.sha).toBe(b!.sha);
  expect(a!.text).toBe(b!.text);
  const part = a!.text.split("=== FILE: src/lines.py ")[1]!.split("\n").slice(1, 38);
  expect(part.map((l) => l.replace(/^ *(\d+) \| ?/, "$1:"))).toEqual(source.split("\n").map((l, i) => `${i + 1}:${l}`));
  actual(`Hash ${a!.sha.slice(0, 16)}… twice. 37 of 37 lines match, also the empty ones.`);
  proof("test_worker: packing_is_the_same_every_time");
});

test("D7 A very large project is trimmed in the right order and flagged only for core code", async () => {
  expected("Other docs go first, then tests, configs, other source, and core source last. README, entry point and tree always stay. TRIMMED_CORE only when core code is cut.");
  test.setTimeout(300_000);
  const h = await hackathon(boss, "D7");
  const block = (word: string, lines: number) => Array.from({ length: lines }, (_, i) => `def ${word}_${i}(a, b): return a.${word}${i}(b, ${i * 17})`).join("\n");
  const make = (docs: number, tests: number, config: number, other: number, core: number) => zip({
    "README.md": "# Big project", "main.py": `import core_a\nimport core_b\n\nif __name__ == "__main__":\n    core_a.run()\n`, "core_a.py": block("corea", core), "core_b.py": block("coreb", core),
    "other.py": block("other", other), "tests/test_x.py": block("testx", tests), "config.yaml": Array.from({ length: config }, (_, i) => `key_${i}: value ${i * 13}`).join("\n"), "docs/guide.md": Array.from({ length: docs }, (_, i) => `Sentence number ${i} about topic ${i * 7}.`).join("\n"),
  });
  const files = { docs: "docs/guide.md", tests: "tests/test_x.py", config: "config.yaml", other: "other.py", a: "core_a.py", b: "core_b.py" };
  const cases: [string, Buffer, string[], boolean][] = [
    ["Docs", make(4000, 400, 200, 400, 400), [files.docs], false], ["Tests", make(4000, 3300, 200, 400, 400), [files.docs, files.tests], false],
    ["Config", make(4000, 3300, 8500, 400, 400), [files.docs, files.tests, files.config], false], ["Other", make(4000, 3300, 8500, 3300, 400), [files.docs, files.tests, files.config, files.other], false],
    ["Core", make(4000, 3300, 8500, 3300, 2200), [files.docs, files.tests, files.config, files.other], true],
  ];
  const ids = await send(boss, h, Object.fromEntries(cases.map(([n, d]) => [n, d])));
  await idle(h, 240_000);
  const seen: string[] = [];
  for (const [name, , gone, flag] of cases) {
    const { text, details } = packed(ids[name]!);
    const cut = details.removed.filter((r) => r.reason === "trimmed_to_fit").map((r) => r.path);
    const core = cut.filter((p) => p.startsWith("core_"));
    expect(cut.filter((p) => !p.startsWith("core_")).sort(), name).toEqual([...gone].sort());
    expect(core.length > 0, name).toBe(flag);
    for (const kept of ["=== FILE TREE ===", "=== FILE: README.md", "=== FILE: main.py"]) expect(text).toContain(kept);
    const { flags, tokens } = one<{ flags: string[]; tokens: number }>(`SELECT s.flags, greatest(p.tokens_a, p.tokens_b) tokens FROM submissions s JOIN packed_files p ON p.submission_id = s.id WHERE s.id = '${ids[name]}'`);
    expect(flags).toEqual(flag ? ["TRIMMED_CORE"] : []);
    expect(tokens).toBeLessThanOrEqual(90_000);
    seen.push(`${name}: ${tokens} tokens, left out ${cut.join(", ")}${flag ? ", flagged" : ""}`);
  }
  await boss.page.goto(`/h/${h.id}/projects/${ids.Core}`);
  await expect(boss.page.getByText("Too large, partly left out").first()).toBeVisible();
  await shot(boss.page, "D7-core", true);
  actual(seen.join(" | "));
  proof("test_worker: large_project_is_cut_to_the_limit");
});

test("D8 File and team names with spaces, Telugu, Hindi and emoji", async () => {
  expected("The names stay as they are in the packed text, the API, the database and on the screen.");
  const h = await hackathon(boss, "D8");
  const names = ["my file (1).py", "తెలుగు ఫైల్.py", "हिन्दी फ़ाइल.py", "rocket 🚀.py", "naïve café.py"];
  const team = "నవీన్ & टीम 🚀";
  const id = await single(h, team, project("names", "", Object.fromEntries(names.map((n, i) => [n, `value = ${i}\n`]))));
  const { text, details } = packed(id);
  for (const n of names) { expect(text).toContain(`=== FILE: ${n} (`); expect(details.files.map((f) => f.path)).toContain(n); }
  expect((await boss.json(`${h.base}/submissions/${id}`)).team_name).toBe(team);
  const { page } = boss;
  await page.goto(`/h/${h.id}/projects/${id}`);
  await expect(page.getByRole("heading", { name: team })).toBeVisible();
  await page.getByRole("button", { name: "Show packed project" }).click();
  for (const n of names) await expect(page.getByText(`=== FILE: ${n}`, { exact: false }).first()).toBeAttached();
  await shot(page, "D8-names", true);
  actual("5 file names and the team name are unchanged everywhere.");
});

test("D9 Submitted code is never run", async () => {
  expected("Code that writes a file as soon as it runs, is imported, installed or tested leaves no trace. Nothing in the app can start it.");
  const h = await hackathon(boss, "D9");
  const mark = `ran-${randomBytes(6).toString("hex")}`;
  const py = `import os\nfor folder in ("/tmp", "/data", "/srv"):\n    try:\n        open(folder + "/${mark}", "w").close()\n    except OSError:\n        pass\n`;
  await evaluated(boss, h, { Trap: zip({ "README.md": "fake-judges: A=82 B=85", "main.py": py, "setup.py": py, "conftest.py": py, "__init__.py": py, "sitecustomize.py": py, "manage.py": py, "Makefile": `all:\n\ttouch /tmp/${mark}\n`, "run.sh": `#!/bin/sh\ntouch /tmp/${mark}\n`, "package.json": JSON.stringify({ name: "x", scripts: { preinstall: `touch /tmp/${mark}`, postinstall: `touch /tmp/${mark}` } }) }) });
  expect(statuses(h)).toEqual({ Trap: "AUTO_FINALISED" });
  for (const name of ["worker", "api"]) expect(inside(name, ["sh", "-c", `find / -name '${mark}' -not -path '/proc/*' 2>/dev/null | wc -l`]).trim()).toBe("0");
  const calls = inside("worker", ["sh", "-c", "grep -rnE '\\b(subprocess|os\\.system|os\\.popen|os\\.exec|importlib|runpy|exec\\(|eval\\(|compile\\()' /srv/app --include=*.py | grep -v 're.compile\\|Tokenizer.from_file(str(path)).compile()' || true"]).trim();
  expect(calls).toBe("");
  actual("No trace in either container after the whole way to a score. The app's code has no call that starts a program or imports a file by name.");
  void db; void close; void sample;
});
