/** Reads the saved text for the Preview. The text itself is what the judges get, so nothing else is used here. */
export type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "text"; text: string }
  | { type: "list"; items: { depth: number; mark: string; text: string }[] }
  | { type: "table"; header: string[] | null; rows: string[][] }
  | { type: "csv"; name: string; total: number; columns: { name: string; type: string; empty: string; example: string }[]; rows: string[][] };

const HEADING = /^(#{1,6}) +(.+)$/;
const ITEM = /^( *)(-|\d+\.) +(.+)$/;
const RULE = /^\|( *:?-{3,}:? *\|)+$/;
/** The first line of CSV data, as backend/app/reader/plain.py writes it. */
const CSV = /^CSV data: ([\d,]+) rows? and ([\d,]+) columns?\. (?:Showing .+|No rows are shown)\.$/;

const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replaceAll("\\|", "|"));
export const isNumber = (text: string) => /^[+-]?\d+([.,]\d+)*%?$/.test(text);
const isPipe = (line: string) => line.startsWith("|") && line.length > 1;
/** Rows that were read from a PDF have bars only between the cells. */
const isLoose = (line: string) => !line.startsWith("|") && line.includes(" | ");

export function toBlocks(text: string): Block[] {
  const lines = text.split("\n");
  const out: Block[] = [];
  let at = 0;
  const skipEmpty = () => { while (at < lines.length && !lines[at]!.trim()) at++; };
  const take = (wanted: (line: string) => boolean) => { const from = at; while (at < lines.length && wanted(lines[at]!)) at++; return lines.slice(from, at); };
  const table = (): Extract<Block, { type: "table" }> => {
    const rows = take(isPipe);
    const body = (list: string[]) => list.map(cells);
    return rows.length > 1 && RULE.test(rows[1]!.trim()) ? { type: "table", header: cells(rows[0]!), rows: body(rows.slice(2)) } : { type: "table", header: null, rows: body(rows) };
  };

  for (skipEmpty(); at < lines.length; skipEmpty()) {
    const line = lines[at]!;
    const heading = HEADING.exec(line);
    const csv = CSV.exec(line);
    if (heading) {
      out.push({ type: "heading", level: heading[1]!.length, text: heading[2]! });
      at++;
    } else if (csv) {
      const start = at++;
      skipEmpty();
      const list = table();
      const known = list.header?.join() === "Column,Type,Empty values,Example";
      if (!known) { at = start + 1; out.push({ type: "text", text: line }); continue; }
      const columns = list.rows.map((r) => ({ name: r[0] ?? "", type: r[1] ?? "", empty: r[2] ?? "", example: r[3] ?? "" }));
      const after = at;
      skipEmpty();
      const data = at < lines.length && isPipe(lines[at]!) ? table() : null;
      const belongs = data?.header?.length === columns.length;
      if (!belongs) at = after;
      // The name of the file is the heading directly above it.
      const above = out.at(-1);
      const name = above?.type === "heading" ? above.text : "CSV data";
      if (above?.type === "heading") out.pop();
      out.push({ type: "csv", name, total: Number(csv[1]!.replaceAll(",", "")), columns, rows: belongs ? data.rows : [] });
    } else if (isPipe(line)) {
      out.push(table());
    } else if (isLoose(line) && isLoose(lines[at + 1] ?? "")) {
      const rows = take(isLoose).map(cells);
      // Words above numbers are the names of the columns.
      const named = !rows[0]!.some(isNumber) && rows.slice(1).some((r) => r.some(isNumber));
      out.push({ type: "table", header: named ? rows[0]! : null, rows: named ? rows.slice(1) : rows });
    } else if (ITEM.test(line)) {
      out.push({ type: "list", items: take((l) => ITEM.test(l)).map((l) => { const [, space, mark, words] = ITEM.exec(l)!; return { depth: Math.min(4, Math.floor(space!.length / 2)), mark: mark!, text: words! }; }) });
    } else {
      const first = at;
      const words = take((l) => l.trim() !== "" && !HEADING.test(l) && !CSV.test(l) && !isPipe(l) && !ITEM.test(l) && !(isLoose(l) && at > first && isLoose(lines[at + 1] ?? "")));
      out.push({ type: "text", text: words.join("\n") });
    }
  }
  return out;
}

// The lengths are limited, so a strange text cannot make the search slow.
const EMAIL = /(?<![\p{L}\d._%+-])[\p{L}\d._%+-]{1,64}@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu;
const PHONE = /(?<![\p{L}\d.,/-])(?:\+|00)?\(?\d(?:[ ()-]{0,2}\d){7,14}(?![\p{L}\d.,]*\d)/gu;
const DATE = /\d{4}-\d{1,2}-\d{1,2}|\d{1,2}-\d{1,2}-\d{4}/;

/** What looks like an email address or a phone number. It can be wrong, so it only warns. */
export function personalData(text: string): { emails: string[]; phones: string[] } {
  const emails = [...new Set(text.match(EMAIL) ?? [])];
  const phones = [...new Set((text.match(PHONE) ?? []).filter((found) => {
    const digits = found.replace(/\D/g, "").length;
    if (DATE.test(found)) return false;
    return /^(\+|00)/.test(found) || (digits >= 10 && digits <= 12);
  }))];
  return { emails, phones };
}
