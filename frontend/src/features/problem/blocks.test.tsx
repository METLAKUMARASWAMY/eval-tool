import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { personalData, toBlocks } from "@/features/problem/blocks";
import { ProblemPreview } from "@/features/problem/problem-preview";

const CSV = [
  "# teams.csv", "", "CSV data: 3,055 rows and 3 columns. Showing the first 2 rows.", "",
  "| Column | Type | Empty values | Example |", "| --- | --- | --- | --- |", "| id | whole number | 0 | 1 |", "| code | text | 0 | 001 |", "| note | text | 1204 | a \\| b |", "",
  "| id | code | note |", "| --- | --- | --- |", "| 1 | 001 |  |", "| 2 | 002 | <b>x</b> |",
].join("\n");

describe("reading the text", () => {
  it("finds headings, lists, tables and text", () => {
    expect(toBlocks("# A\n\nOne\ntwo\n\n- x\n  - y\n1. z\n\n| a | b |\n| --- | --- |\n| 1 |  |")).toEqual([
      { type: "heading", level: 1, text: "A" }, { type: "text", text: "One\ntwo" },
      { type: "list", items: [{ depth: 0, mark: "-", text: "x" }, { depth: 1, mark: "-", text: "y" }, { depth: 0, mark: "1.", text: "z" }] },
      { type: "table", header: ["a", "b"], rows: [["1", ""]] },
    ]);
  });
  it("reads tables from a PDF, which have no line under the header", () => {
    expect(toBlocks("Criterion | Marks\nIdea | 40")).toEqual([{ type: "table", header: ["Criterion", "Marks"], rows: [["Idea", "40"]] }]);
    expect(toBlocks("this | that is one line")).toEqual([{ type: "text", text: "this | that is one line" }]);
  });
  it("finds CSV data with its name, all rows of the file and the columns", () => {
    expect(toBlocks(CSV)).toEqual([{ type: "csv", name: "teams.csv", total: 3055, columns: [{ name: "id", type: "whole number", empty: "0", example: "1" }, { name: "code", type: "text", empty: "0", example: "001" }, { name: "note", type: "text", empty: "1204", example: "a | b" }], rows: [["1", "001", ""], ["2", "002", "<b>x</b>"]] }]);
  });
  it("never loses a word, whatever the text is", () => {
    for (const text of ["CSV data: 3 rows and 2 columns. Showing all 3 rows.\n\nNo table", "|", "| a", "#", "- ", "a | b\n\n| --- |\n# x", "| --- |\n| --- |", `${CSV}\n\n| other | table |\n| --- | --- |\n| q | w |`, CSV.replace("| id | code | note |", "| id | code |")]) {
      const seen = JSON.stringify(toBlocks(text));
      for (const word of text.match(/[a-z]+/gi) ?? []) if (!/^(rows?|and|columns?|Showing|all|the|first|data|CSV|Column|Type|Empty|values|Example)$/.test(word)) expect(seen).toContain(word);
    }
  });
  it("stays fast with a very long text", () => {
    const started = performance.now();
    toBlocks("word | word ".repeat(20_000) + "\n" + "| a ".repeat(20_000) + "\n" + " ".repeat(50_000) + "x\n");
    personalData("a.".repeat(50_000) + "1 (".repeat(50_000));
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe("the preview", () => {
  it("shows a CSV as a real table", () => {
    render(<ProblemPreview text={CSV} />);
    expect(screen.getByText("3,055 rows, 3 columns. Showing the first 2 of 3,055 rows")).toBeDefined();
    const rows = within(screen.getByRole("group", { name: "Rows of teams.csv" }));
    expect(rows.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Row", "id", "code", "note"]);
    const first = within(rows.getAllByRole("row")[1]!).getAllByRole("cell");
    expect(first.map((c) => c.textContent)).toEqual(["1", "1", "001", "empty"]);
    // Numbers stand on the right, a code such as 001 does not.
    expect(first.map((c) => c.className.includes("text-right"))).toEqual([true, true, false, false]);
    expect(rows.getAllByRole("columnheader")[1]!.className).toContain("sticky");
    const columns = within(screen.getByRole("group", { name: "Columns of teams.csv", hidden: true }));
    expect(columns.getByText("1,204")).toBeDefined();
    expect(columns.getByText("a | b")).toBeDefined();
  });
  it("shows everything as text and never as HTML", () => {
    const evil = `# <img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\n- [link](javascript:alert(1))\n\n${CSV}`;
    const { container } = render(<ProblemPreview text={evil} />);
    expect(container.querySelector("script, img, a, b, iframe")).toBeNull();
    expect(screen.getByText("<b>x</b>")).toBeDefined();
    expect(screen.getByRole("heading", { name: "<img src=x onerror=alert(1)>" })).toBeDefined();
  });
  it("never skips a heading level", () => {
    render(<ProblemPreview text={"### Deep\n\n###### Deeper\n\n# Top"} level={3} />);
    expect(screen.getAllByRole("heading").map((h) => h.tagName)).toEqual(["H3", "H4", "H3"]);
  });
});

describe("personal data", () => {
  it.each(["a.b+c@mail.example.co.uk", "+91 98765 43210", "0044 20 7946 0958", "(020) 7946 0958", "98765-43210"])("finds %s", (text) => {
    const { emails, phones } = personalData(`Ask ${text}, please.`);
    expect([...emails, ...phones]).toEqual([text]);
  });
  it.each(["2026-12-28", "28-12-2026 2026-12-30", "18.01 73.01", "3,055 rows", "@team", "version 1.2.3", "| 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |", "id 1234567890123456789", "10:00 to 12:00"])("does not warn about %s", (text) => {
    expect(personalData(text)).toEqual({ emails: [], phones: [] });
  });
});
