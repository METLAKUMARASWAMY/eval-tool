import { ArrowDown, ArrowUp, CircleCheck, CircleX, RotateCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DEFAULT_ROWS, ROW_CHOICES, baseName, type ProblemFile, type ProblemPart } from "@/features/problem/types";
import { Select } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { formatSize, plural } from "@/lib/format";

export interface Item { key: number; file: File; state: "sending" | "reading" | "done" | "failed"; progress: number; message?: string; id?: string; data?: ProblemFile }

function Skipped({ data }: { data: ProblemFile }) {
  if (!data.skipped_total) return null;
  return (
    <details className="text-[13px]">
      <summary className="cursor-pointer text-primary">{plural(data.skipped_total, "file")} not used</summary>
      <ul className="mt-1 max-h-48 divide-y overflow-y-auto rounded-md border">
        {data.skipped.map((s) => <li key={s.path} className="grid gap-x-3 px-3 py-1.5 sm:grid-cols-2"><code className="font-mono text-xs leading-5 break-all">{s.path}</code><span className="text-muted">{s.reason}</span></li>)}
      </ul>
    </details>
  );
}

interface Props { items: Item[]; starterFrom: string | null; onStarter: (id: string | null) => void; onRetry: (item: Item) => void; onRemove: (item: Item) => void }

/** Every upload with its result. */
export function FileList({ items, starterFrom, onStarter, onRetry, onRemove }: Props) {
  return (
    <ul aria-label="Files" className="divide-y rounded-md border">
      {items.map((item) => (
        <li key={item.key} className="flex items-start gap-3 px-3 py-2.5">
          <div className="grid min-w-0 flex-1 gap-1">
            <p className="break-all"><span className="font-medium">{item.file.name}</span> <span className="text-[13px] text-muted">{formatSize(item.file.size)}</span></p>
            {item.state === "sending" && <progress aria-label={`Uploading ${item.file.name}`} className="h-2 w-full accent-primary" value={item.progress} />}
            {item.state === "reading" && <p role="status" className="text-[13px] text-muted">Reading the text…</p>}
            {item.state === "failed" && <p role="alert" className="flex items-start gap-1.5 text-[13px] text-danger"><CircleX className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span>{item.message}</span></p>}
            {item.state === "done" && item.data && (
              <>
                <p className="flex items-start gap-1.5 text-[13px] text-success"><CircleCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span>{item.data.kind === "ZIP" ? `${plural(item.data.parts.length, "document")} found` : "Text read"}</span></p>
                <Skipped data={item.data} />
                {item.data.code_total > 0 && (
                  <div className="rounded-md bg-subtle px-3 py-2 text-[13px]">
                    <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={starterFrom === item.id} onChange={(e) => onStarter(e.target.checked ? item.id! : null)} />
                      <span><span className="font-medium">Use as starter code</span><span className="block text-muted">{plural(item.data.code_total, "code file")}. Choose this if every team got this code. It is then ignored when projects are compared. The judges never get it.</span></span></label>
                    <details className="mt-1"><summary className="cursor-pointer text-primary">Show the code files</summary><ul className="mt-1 max-h-40 overflow-y-auto font-mono text-xs leading-5 break-all">{item.data.code.map((c) => <li key={c}>{c}</li>)}</ul></details>
                  </div>
                )}
              </>
            )}
          </div>
          {item.state === "failed" && <Button size="sm" onClick={() => onRetry(item)} aria-label={`Try again: ${item.file.name}`}><RotateCw aria-hidden />Try again</Button>}
          {item.state !== "sending" && <Button size="icon" variant="ghost" onClick={() => onRemove(item)} aria-label={`Remove ${item.file.name}`}><Trash2 aria-hidden /></Button>}
        </li>
      ))}
    </ul>
  );
}

interface ChoiceProps { parts: ProblemPart[]; off: Set<string>; rows: Record<string, string>; onRows: (id: string, rows: string) => void; onToggle: (id: string) => void; onMove: (index: number, by: -1 | 1) => void }

/** Which documents belong to the statement, and in which order. */
export function DocumentChoice({ parts, off, rows, onRows, onToggle, onMove }: ChoiceProps) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 font-medium">Documents for the problem statement, in this order</legend>
      <ol className="divide-y rounded-md border">
        {parts.map((p, index) => {
          const usable = p.state === "READY";
          return (
            <li key={p.id} className="flex items-start gap-2 px-3 py-2">
              <div className="grid min-w-0 flex-1 gap-1.5">
              <label className={cn("flex min-w-0 items-start gap-2.5", !usable && "text-muted")}>
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" disabled={!usable} checked={usable && !off.has(p.id)} onChange={() => onToggle(p.id)} />
                <span className="min-w-0"><span className="font-medium break-all">{p.name}</span>
                  {p.problem && <span className="block text-[13px] text-danger">{p.problem}</span>}
                  {p.notes.map((n) => <span key={n} className="block text-[13px] text-warning">{n}</span>)}</span>
              </label>
              {usable && p.rows && !off.has(p.id) && (
                <label className="flex flex-wrap items-center gap-2 pl-6.5 text-[13px]">Rows for the judges
                  <Select className="h-8 w-20" aria-label={`Rows for the judges from ${baseName(p.name)}`} value={rows[p.id] ?? DEFAULT_ROWS} onChange={(e) => onRows(p.id, e.target.value)}>{ROW_CHOICES.map((n) => <option key={n}>{n}</option>)}</Select>
                  <span className="nums text-muted">of {(p.row_count ?? 0).toLocaleString("en")}. The list of columns is always sent.</span>
                </label>
              )}
              </div>
              {parts.length > 1 && (
                <span className="flex shrink-0">
                  <Button size="icon" variant="ghost" disabled={index === 0} onClick={() => onMove(index, -1)} aria-label={`Move ${baseName(p.name)} up`}><ArrowUp aria-hidden /></Button>
                  <Button size="icon" variant="ghost" disabled={index === parts.length - 1} onClick={() => onMove(index, 1)} aria-label={`Move ${baseName(p.name)} down`}><ArrowDown aria-hidden /></Button>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </fieldset>
  );
}
