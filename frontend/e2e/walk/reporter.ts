import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

/** Keeps the newest result of each check in results.json. scripts/walkthrough-report.py makes RESULTS.md. */
export default class implements Reporter {
  file = `${process.env.WALK_OUT}/results.json`;
  onTestEnd(test: TestCase, result: TestResult) {
    const id = /^([A-Q]\d+[a-z]?) /.exec(test.title)?.[1];
    if (!id || result.status === "skipped") return;
    const all = existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) : {};
    // oxlint-disable-next-line no-control-regex
    const plain = (result.error?.message ?? "").replace(/\u001b\[[0-9;]*m/g, "");
    const note = (type: string) => result.annotations.filter((a) => a.type === type).map((a) => a.description ?? "");
    const before = all[id];
    all[id] = {
      check: test.title.slice(id.length + 1), pass: result.status === "passed", expected: note("expected"), actual: note("actual"), proof: note("proof"),
      error: plain.split("\n").slice(0, 6).join(" ").slice(0, 400), at: new Date().toISOString(),
      failures: [...(before?.failures ?? []), ...(result.status === "passed" ? [] : [plain.split("\n")[0]])].slice(-10),
    };
    writeFileSync(this.file, `${JSON.stringify(all, null, 1)}\n`);
  }
}
