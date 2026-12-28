import { FolderArchive } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Badge, STATUSES, type Status, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader } from "@/components/ui/section";
import { EmptyState } from "@/components/ui/states";
import { type Page, type Project, useHackathonData } from "@/features/hackathon/data";
import { FLAG_LABEL } from "@/features/projects/labels";
import { formatDate, plural } from "@/lib/format";
import { formatMark } from "@/lib/marks";
import { usePage } from "@/routes";

const words = (status: string) => (status.charAt(0) + status.slice(1).toLowerCase()).replaceAll("_", " ");

export function ProjectsPage() {
  const { me, hackathon } = usePage();
  const [query, setQuery] = useSearchParams();
  const [text, setText] = useState(query.get("search") ?? "");
  const viewer = me.role === "VIEWER";
  const showScores = !viewer || hackathon.status === "PUBLISHED";
  const status = STATUSES.find((s) => s === query.get("status"));
  const page = Math.max(1, Number(query.get("page")) || 1);
  const search = query.get("search") ?? "";
  // The search in the top bar can change the address while this page is open.
  const [shown, setShown] = useState(search);
  if (shown !== search) { setShown(search); setText(search); }
  const params = new URLSearchParams({ page: String(page), ...(status && { status }), ...(search && { search }) });
  const list = useHackathonData<Page<Project>>(hackathon.id, `/submissions?${params}`, { refetchInterval: 5000 });
  const go = (change: Record<string, string>) => setQuery((old) => {
    const next = new URLSearchParams(old);
    if (!("page" in change)) next.delete("page");
    for (const [key, value] of Object.entries(change)) if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });
  const filtered = Boolean(status || search);
  return (
    <>
      <PageHeader title="Projects" description={hackathon.name}
        action={me.role === "ADMIN" && <Button asChild variant="primary"><Link to="../upload">Upload projects</Link></Button>} />
      <form role="search" className="mt-5 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); go({ search: text.trim() }); }}>
        <Field label="Team" className="w-full sm:w-64">{(f) => <Input {...f} type="search" value={text} maxLength={120} onChange={(e) => { setText(e.target.value); if (!e.target.value) go({ search: "" }); }} />}</Field>
        <Field label="Status" className="w-full sm:w-52">
          {(f) => (
            <Select {...f} value={status ?? ""} onChange={(e) => go({ status: e.target.value })}>
              <option value="">All</option>
              {STATUSES.filter((s) => s !== "FAILED" && !(viewer ? ["ON_HOLD", "DISQUALIFIED"] : ["NOT_RANKED"]).includes(s)).map((s) => <option key={s} value={s}>{words(s)}</option>)}
            </Select>
          )}
        </Field>
        <Button type="submit">Search</Button>
      </form>
      <div className="mt-4 rounded-md border bg-surface shadow-sm">
        <Loaded query={list} label="Loading projects">
          {({ items, total, page_size }) => items.length === 0 ? (
            <EmptyState icon={FolderArchive} title={filtered ? "No project matches" : "No projects yet"}>
              {filtered ? "Change the team or status to see more." : me.role === "ADMIN" ? "Upload one ZIP for each team." : "Projects appear here after an Admin uploads them."}
            </EmptyState>
          ) : (
            <>
              <table className="w-full table-fixed text-left sm:table-auto">
                <caption className="sr-only">Projects</caption>
                <thead className="border-b text-[13px] text-muted">
                  <tr><th className="px-4 py-2.5 font-medium sm:px-5">Team</th><th className="py-2.5 pr-4 font-medium sm:px-3">Status</th>{showScores && <th className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">Score</th>}{!viewer && <th className="hidden px-3 py-2.5 font-medium lg:table-cell">Notes</th>}<th className="hidden px-5 py-2.5 font-medium sm:table-cell">Uploaded</th></tr>
                </thead>
                <tbody className="divide-y">
                  {items.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5 wrap-anywhere sm:px-5">
                        {viewer ? <span className="font-medium break-words">{p.team_name}</span>
                          : <Link to={p.id} className="font-medium break-words text-primary underline underline-offset-3">{p.team_name}</Link>}
                        {!viewer && (p.version! > 1 || p.is_kept !== true) && <span className="text-[13px] text-muted"> version {p.version}</span>}
                        <Notes project={p} className="mt-1 max-sm:[&>span]:h-auto max-sm:[&>span]:whitespace-normal lg:hidden" />
                      </td>
                      <td className="py-2.5 pr-4 sm:px-3"><ProjectStatus project={p} />{p.score != null && <p className="nums mt-1 font-medium sm:hidden">Score {formatMark(p.score)}</p>}</td>
                      {showScores && <td className="nums hidden px-3 py-2.5 text-right font-medium sm:table-cell">{p.score == null ? <span className="text-muted" aria-label="No score">–</span> : formatMark(p.score)}</td>}
                      {!viewer && <td className="hidden px-3 py-2.5 lg:table-cell"><Notes project={p} /></td>}
                      <td className="nums hidden px-5 py-2.5 whitespace-nowrap text-muted sm:table-cell">{formatDate(p.uploaded_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex items-center justify-between gap-3 border-t px-5 py-2.5 text-muted">
                <span>{plural(total, "project")}</span>
                {total > page_size && (
                  <span className="flex items-center gap-2">
                    <Button size="sm" disabled={page <= 1} onClick={() => go({ page: String(page - 1) })}>Previous</Button>
                    <span className="nums">Page {page} of {Math.ceil(total / page_size)}</span>
                    <Button size="sm" disabled={page * page_size >= total} onClick={() => go({ page: String(page + 1) })}>Next</Button>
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

/** These wait for a job. The server uses the same list for the results and the dashboard. */
const WORKING: Status[] = ["UPLOADED", "PACKED", "QUEUED", "EVALUATING", "VERIFYING"];

/** A failed job is shown as failed while the project waits for it, because it cannot move on by itself. */
export const ProjectStatus = ({ project }: { project: Project }) => <StatusBadge status={project.job_state === "FAILED" && WORKING.includes(project.status) ? "FAILED" : project.status} />;

export function Notes({ project, className }: { project: Project; className?: string }) {
  const notes = [
    project.is_kept === null && <Badge key="choose" tone="warning">Choose a version</Badge>,
    project.is_kept === false && <Badge key="old">Not the kept version</Badge>,
    project.is_late && <Badge key="late">Late</Badge>,
    ...(project.flags ?? []).map((flag) => <Badge key={flag} tone="warning">{FLAG_LABEL[flag] ?? flag}</Badge>),
  ].filter(Boolean);
  return notes.length ? <span className={`flex flex-wrap gap-1.5 ${className ?? ""}`}>{notes}</span> : null;
}
