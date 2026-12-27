import { ChartColumn, Table2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/section";

interface Props {
  title: string;
  description: string;
  legend?: ReactNode;
  columns: string[];
  rows: (string | number)[][];
  children: ReactNode;
}

/** Every chart can also be read as a table. */
export function ChartFrame({ title, description, legend, columns, rows, children }: Props) {
  const [table, setTable] = useState(false);
  return (
    <Panel
      title={title}
      description={description}
      action={
        <Button variant="ghost" size="sm" className="-mr-2 text-muted" onClick={() => setTable(!table)} aria-label={`${table ? "Show chart" : "Show table"}: ${title}`}>
          {table ? <><ChartColumn aria-hidden />Chart</> : <><Table2 aria-hidden />Table</>}
        </Button>
      }
    >
      {table ? (
        <div className="h-66 overflow-auto" tabIndex={0} role="region" aria-label={`${title} table`}>
          <table className="nums w-full">
            <thead className="sticky top-0 bg-surface text-left text-[13px] text-muted">
              <tr>{columns.map((c, i) => <th key={c} scope="col" className={`border-b py-1.5 font-medium ${i ? "pl-4 text-right" : ""}`}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row[0]} className="border-b last:border-0">
                  {row.map((cell, i) => <td key={i} className={`py-1.5 ${i ? "pl-4 text-right" : ""}`}>{cell}</td>)}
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
    </Panel>
  );
}
