import type { Report, ReportBlock } from "@/features/hackathon/data";
import { cn } from "@/lib/cn";

const CELL = "px-3 py-2 align-top first:pl-5 last:pr-5";

function MarksTable({ block, title }: { block: Extract<ReportBlock, { type: "table" }>; title: string }) {
  const last = block.columns.length - 1;
  const isText = (i: number) => i === 0 || (block.text_last && i === last);
  const width = (i: number) => (i === 0 ? "min-w-36" : isText(i) ? "min-w-56" : "");
  // On a small screen the texts stand below the table. In the last column they would be outside the screen.
  const texts = block.text_last ? block.rows.filter((row) => row[last]) : [];
  const wide = (i: number) => (block.text_last && i === last ? "max-lg:hidden" : "");
  return (
    <>
    <div role="region" aria-label={`${title}: table`} tabIndex={0} className="-mx-5 overflow-x-auto border-y">
      <table className="nums w-full text-left">
        <thead className="border-b bg-subtle text-[13px] text-muted">
          <tr>{block.columns.map((c, i) => <th key={i} scope="col" className={cn(CELL, "font-medium", width(i), wide(i), !isText(i) && "text-right")}>{c}</th>)}</tr>
        </thead>
        <tbody className="divide-y">
          {block.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, i) => i === 0
                ? <th key={i} scope="row" className={cn(CELL, "font-medium wrap-anywhere")}>{cell}</th>
                : <td key={i} className={cn(CELL, isText(i) ? "wrap-anywhere whitespace-pre-line" : "text-right whitespace-nowrap", wide(i))}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
        {block.total && (
          <tfoot className="border-t font-semibold">
            <tr>{block.total.map((cell, i) => i === 0 ? <th key={i} scope="row" className={CELL}>{cell}</th> : <td key={i} className={cn(CELL, !isText(i) && "text-right", wide(i))}>{cell}</td>)}</tr>
          </tfoot>
        )}
      </table>
    </div>
    {texts.length > 0 && (
      <dl className="grid gap-3 lg:hidden">
        {texts.map((row, i) => <div key={i}><dt className="font-medium wrap-anywhere">{block.columns[last]}: {row[0]}</dt><dd className="wrap-anywhere whitespace-pre-line text-muted">{row[last]}</dd></div>)}
      </dl>
    )}
    </>
  );
}

function Block({ block, title }: { block: ReportBlock; title: string }) {
  switch (block.type) {
    case "heading":
      return <h2 className="mt-4 text-base font-semibold">{block.text}</h2>;
    case "text":
      return <p className={cn("max-w-prose wrap-anywhere whitespace-pre-line", block.strong && "font-semibold")}>{block.text}</p>;
    case "facts":
      return (
        <dl className="grid gap-y-1.5">
          {block.rows.map(([name, value], i) => <div key={i} className="grid gap-x-4 sm:grid-cols-[9rem_minmax(0,1fr)]"><dt className="text-muted">{name}</dt><dd className="wrap-anywhere">{value}</dd></div>)}
        </dl>
      );
    case "table":
      return <MarksTable block={block} title={title} />;
    case "items":
      return (
        <div className="min-w-0">
          <h3 className="font-medium wrap-anywhere">{block.title}</h3>
          <ul className="mt-1.5 grid gap-3">
            {block.items.map((item, i) => (
              <li key={i} className="border-l-2 pl-3 wrap-anywhere">
                <p className="font-medium">{item.title}</p>
                {item.lines.map((line, n) => <p key={n} className="text-[13px] whitespace-pre-line text-muted">{line}</p>)}
              </li>
            ))}
          </ul>
        </div>
      );
  }
}

/** Draws the same parts as the TXT and PDF files, in the same order. */
export function ReportView({ report }: { report: Report }) {
  let section = report.title;
  return (
    <article aria-label={report.title} className="grid grid-cols-[minmax(0,1fr)] gap-3 overflow-hidden rounded-md border bg-surface px-5 py-4 shadow-sm">
      {report.blocks.map((block, i) => {
        if (block.type === "heading") section = block.text;
        return <Block key={i} block={block} title={section} />;
      })}
    </article>
  );
}
