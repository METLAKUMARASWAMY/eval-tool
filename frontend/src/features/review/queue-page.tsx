import { ClipboardCheck } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, Notice } from "@/components/ui/states";
import { type Page, type ReviewQueueItem, useHackathonData } from "@/features/hackathon/data";
import { REASON_TEXT } from "@/features/review/types";
import { formatDate, plural } from "@/lib/format";
import { formatMark } from "@/lib/marks";
import { usePage } from "@/routes";

const mark = (value: number | null) => (value === null ? "none" : formatMark(value));

/** Projects that wait for a person, and projects that a person finished. */
export function QueuePage() {
  const { hackathon } = usePage();
  const [query, setQuery] = useSearchParams();
  const part = query.get("part") === "DONE" ? "DONE" : "WAITING";
  const page = Math.max(1, Number(query.get("page")) || 1);
  const list = useHackathonData<Page<ReviewQueueItem>>(hackathon.id, `/reviews?part=${part}&page=${page}`, { refetchInterval: 5000 });
  const go = (next: number) => setQuery({ part, page: String(next) });
  const open = hackathon.status === "CLOSED";
  return (
    <>
      <PageHeader title="Review queue" description="Projects that need the decision of a person." />
      {!open && <Notice className="mt-4">{hackathon.status === "PUBLISHED" ? "The results are published, so reviews can no longer change." : "You can review projects after submissions are closed."}</Notice>}
      <Segmented className="mt-5 w-fit" legend="Show" hideLegend value={part} onChange={(next) => setQuery({ part: next })} options={[{ value: "WAITING", label: "Waiting" }, { value: "DONE", label: "Reviewed" }]} />
      <div className="mt-4 rounded-md border bg-surface shadow-sm">
        <Loaded query={list} label="Loading the review queue">
          {({ items, total, page_size }) => items.length === 0 ? (
            <EmptyState icon={ClipboardCheck} title={part === "WAITING" ? "Nothing to review" : "No reviews yet"}>
              {part === "WAITING" ? "Projects appear here when the judges cannot decide." : "Projects appear here after a person gave the final marks."}
            </EmptyState>
          ) : (
            <>
              <ul className="divide-y">
                {items.map((p) => (
                  <li key={p.id} className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:gap-6">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2"><span className="font-medium break-words">{p.team_name}</span>{part === "DONE" && <StatusBadge status={p.status} />}</p>
                      <ul className="mt-0.5 text-[13px] text-muted">{p.reasons.map((r) => <li key={r}>{REASON_TEXT[r]}</li>)}</ul>
                      {p.reviewer && p.reviewed_at && <p className="mt-0.5 text-[13px] text-muted">{p.reviewer}, {formatDate(p.reviewed_at)}</p>}
                    </div>
                    <dl className="nums flex gap-5">
                      <div><dt className="text-[13px] text-muted">Judge A</dt><dd>{mark(p.total_a)}</dd></div>
                      <div><dt className="text-[13px] text-muted">Judge B</dt><dd>{mark(p.total_b)}</dd></div>
                      {p.final_score !== null && <div><dt className="text-[13px] text-muted">Final</dt><dd className="font-semibold">{formatMark(p.final_score)}</dd></div>}
                    </dl>
                    {part === "DONE" ? <Button asChild size="sm" className="justify-self-start"><Link to={`../projects/${p.id}/report`} aria-label={`Open report: ${p.team_name}`}>Open report</Link></Button>
                      : open ? <Button asChild size="sm" variant="primary" className="justify-self-start"><Link to={p.id} aria-label={`Review ${p.team_name}`}>Review</Link></Button> : <span />}
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between gap-3 border-t px-5 py-2.5 text-muted">
                <span>{plural(total, "project")}</span>
                {total > page_size && (
                  <span className="flex items-center gap-2">
                    <Button size="sm" disabled={page <= 1} onClick={() => go(page - 1)}>Previous</Button>
                    <span className="nums">Page {page} of {Math.ceil(total / page_size)}</span>
                    <Button size="sm" disabled={page * page_size >= total} onClick={() => go(page + 1)}>Next</Button>
                  </span>
                )}
              </div>
            </>
          )}
        </Loaded>
      </div>
    </>
  );
}
