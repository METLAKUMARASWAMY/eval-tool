import { ChartColumn, Table2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/section";

interface Props {
  title: string;
  description: string;
  legend?: ReactNode;
  columns: string[];
  rows: (string | number)[][];
  /** Where each row leads, in the same order. */
  hrefs?: (string | undefined)[];
  /** The list with exactly the projects of this chart. */
  open?: { href: string; label: string };
  /** Shown instead of a chart when there is nothing to draw. */
  empty?: string;
  children: ReactNode;
}

/** Every chart can also be read as a table. */
export function ChartFrame({ title, description, legend, columns, rows, hrefs, open, empty, children }: Props) {
  const [table, setTable] = useState(false);
  return (
    <Panel
      title={title}
      description={description}
      action={!empty &&
        <Button variant="ghost" size="sm" className="-mr-2 text-muted" onClick={() => setTable(!table)} aria-label={`${table ? "Show chart" : "Show table"}: ${title}`}>
          {table ? <><ChartColumn aria-hidden />Chart</> : <><Table2 aria-hidden />Table</>}
        </Button>
      }
    >
      {empty ? <p className="grid h-66 place-items-center px-6 text-center text-muted">{empty}</p> : table ? (
        <div className="h-66 overflow-auto" tabIndex={0} role="region" aria-label={`${title} table`}>
          <table className="nums w-full">
            <thead className="sticky top-0 bg-surface text-left text-[13px] text-muted">
              <tr>{columns.map((c, i) => <th key={c} scope="col" className={`border-b py-1.5 font-medium ${i ? "pl-4 text-right" : ""}`}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r} className="border-b last:border-0">
                  {row.map((cell, i) => <td key={i} className={`py-1.5 ${i ? "pl-4 text-right" : "wrap-anywhere"}`}>{i === 0 && hrefs?.[r] ? <Link className="text-primary underline underline-offset-3" to={hrefs[r]}>{cell}</Link> : cell}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex h-66 flex-col gap-2">
          {legend}
          <div className="min-h-0 flex-1">{children}</div>
        </div>
      )}
      {open && !empty && <p className="mt-2 -mb-1 text-[13px]"><Link className="text-primary underline underline-offset-3" to={open.href}>{open.label}</Link></p>}
    </Panel>
  );
}
