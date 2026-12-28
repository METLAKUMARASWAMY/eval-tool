import { type ReactNode, useMemo } from "react";
import { type Block, isNumber, toBlocks } from "@/features/problem/blocks";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";

/** Everything here is drawn as text by React. Nothing in a file can become a part of the page. */
const Cell = ({ children }: { children: string }) => (children ? <>{children}</> : <span className="text-muted italic">empty</span>);
const TH = "sticky top-0 z-10 border-b bg-subtle px-3 py-1.5 text-left text-[13px] font-medium whitespace-nowrap text-muted";
const TD = "border-b px-3 py-1.5 align-top";

/** Wide tables move inside this box, never the page. */
const Scroll = ({ label, children }: { label: string; children: ReactNode }) => (
  <div role="group" aria-label={label} tabIndex={0} className="max-h-96 overflow-auto rounded-md border [&_tbody_tr:last-child_td]:border-0">{children}</div>
);

function Csv({ block, heading }: { block: Extract<Block, { type: "csv" }>; heading: ReactNode }) {
  const { name, total, columns, rows } = block;
  const right = columns.map((c, i) => c.type === "number" || c.type === "whole number" || (rows.length > 0 && rows.every((r) => !r[i] || isNumber(r[i]!)) && rows.some((r) => r[i]) && c.type !== "text"));
  const count = total.toLocaleString("en");
  const shown = total === 0 ? "The file has no rows" : rows.length === 0 ? `Showing 0 of ${count} rows` : rows.length >= total ? `Showing all ${plural(total, "row")}` : `Showing the first ${rows.length} of ${count} rows`;
  return (
    <section aria-label={`CSV file ${name}`} className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <div>{heading}<p className="nums text-[13px] text-muted">{plural(total, "row")}, {plural(columns.length, "column")}. {shown}</p></div>
      {rows.length > 0 && (
        <Scroll label={`Rows of ${name}`}>
          <table className="nums w-full border-separate border-spacing-0">
            <thead><tr><th scope="col" className={cn(TH, "text-right")}>Row</th>{columns.map((c, i) => <th key={i} scope="col" className={cn(TH, right[i] && "text-right")}>{c.name}</th>)}</tr></thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}><td className={cn(TD, "text-right text-muted")}>{r + 1}</td>{columns.map((_, i) => <td key={i} className={cn(TD, (row[i] ?? "").length > 30 ? "min-w-64 wrap-anywhere" : "whitespace-nowrap", right[i] && "text-right")}><Cell>{row[i] ?? ""}</Cell></td>)}</tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}
      <details className="rounded-md border">
        <summary className="cursor-pointer px-3 py-2 font-medium">Columns ({columns.length})</summary>
        <div className="border-t p-2">
          <Scroll label={`Columns of ${name}`}>
            <table className="nums w-full border-separate border-spacing-0">
              <thead><tr>{["Column", "Type", "Empty values", "Example"].map((h) => <th key={h} scope="col" className={cn(TH, h === "Empty values" && "text-right")}>{h}</th>)}</tr></thead>
              <tbody>{columns.map((c, i) => <tr key={i}><td className={cn(TD, "font-medium wrap-anywhere")}>{c.name}</td><td className={cn(TD, "whitespace-nowrap")}>{c.type}</td><td className={cn(TD, "text-right")}>{isNumber(c.empty) ? Number(c.empty).toLocaleString("en") : c.empty}</td><td className={cn(TD, "min-w-32 wrap-anywhere")}><Cell>{c.example}</Cell></td></tr>)}</tbody>
            </table>
          </Scroll>
          <p className="mt-2 text-[13px] text-muted">Calculated from the whole file.</p>
        </div>
      </details>
    </section>
  );
}

const SIZE = ["", "text-lg font-semibold", "text-base font-semibold", "font-semibold", "font-medium"];

/** The text as people read it. `level` is the level of the first heading, below the headings of the page. */
export function ProblemPreview({ text, level = 2 }: { text: string; level?: 2 | 3 | 4 }) {
  const blocks = useMemo(() => toBlocks(text), [text]);
  // Headings never skip a level, whatever the file does.
  let last = level - 1;
  const heading = (words: string, wanted: number) => {
    last = Math.min(6, last + 1, level + wanted - 1);
    const Tag = `h${last}` as "h2" | "h3" | "h4" | "h5" | "h6";
    return <Tag className={cn("wrap-anywhere", SIZE[Math.min(4, wanted)])}>{words}</Tag>;
  };
  if (!text.trim()) return <p className="text-muted">There is no text yet.</p>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {blocks.map((b, i) => {
        switch (b.type) {
          case "heading": return <div key={i} className={i ? "mt-2" : undefined}>{heading(b.text, b.level)}</div>;
          case "text": return <p key={i} className="wrap-anywhere whitespace-pre-line">{b.text}</p>;
          case "list": return (
            <ul key={i} className="grid gap-1">
              {b.items.map((item, n) => <li key={n} className={cn("flex gap-2 wrap-anywhere", ["", "pl-5", "pl-10", "pl-15", "pl-20"][item.depth])}><span className="nums shrink-0 text-muted" aria-hidden={item.mark === "-" || undefined}>{item.mark === "-" ? "•" : item.mark}</span><span className="min-w-0">{item.text}</span></li>)}
            </ul>
          );
          case "table": {
            const width = Math.max(b.header?.length ?? 0, ...b.rows.map((r) => r.length));
            const all = Array.from({ length: width }, (_, c) => c);
            const right = all.map((c) => b.rows.some((r) => r[c]) && b.rows.every((r) => !r[c] || isNumber(r[c]!)));
            return (
              <Scroll key={i} label={`Table: ${(b.header ?? b.rows[0] ?? []).join(", ").slice(0, 80)}`}>
                <table className="nums w-full border-separate border-spacing-0">
                  {b.header && <thead><tr>{all.map((c) => <th key={c} scope="col" className={cn(TH, "whitespace-normal", right[c] && "text-right")}>{b.header![c] ?? ""}</th>)}</tr></thead>}
                  <tbody>{b.rows.map((r, n) => <tr key={n}>{all.map((c) => <td key={c} className={cn(TD, "wrap-anywhere", right[c] && "text-right")}><Cell>{r[c] ?? ""}</Cell></td>)}</tr>)}</tbody>
                </table>
              </Scroll>
            );
          }
          case "csv": return <Csv key={i} block={b} heading={heading(b.name, 1)} />;
        }
      })}
    </div>
  );
}
