import { useMutation } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, Download, Trophy, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Badge, STATUSES, type Status, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { Menu, MenuChoice, MenuLabel } from "@/components/ui/menu";
import { PageHeader } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, Notice } from "@/components/ui/states";
import { type Page, useHackathonData } from "@/features/hackathon/data";
import { FILTERS, type Filters, LEADERBOARD, chosen, query, readFilters, statusOf } from "@/features/results/filters";
import { REASON_TEXT, type ReasonCode } from "@/features/review/types";
import { cn } from "@/lib/cn";
import { download } from "@/lib/api";
import { formatDate, plural } from "@/lib/format";
import { formatMark } from "@/lib/marks";
import { usePage } from "@/routes";

export interface ResultRow {
  id: string; team_name: string; status: Status; uploaded_at: string; score: number | null; rank: number | null;
  /** The server leaves the rest out for Viewers. */
  judge_a?: number | null; judge_b?: number | null; gap?: number | null; round?: number | null; by_person?: boolean; reasons?: ReasonCode[];
}
export interface Results extends Page<ResultRow> { provisional: boolean; rubric_version: number | null; test_mode?: boolean }

const words = (status: string) => (status.charAt(0) + status.slice(1).toLowerCase()).replaceAll("_", " ");
const mark = (value?: number | null) => (value == null ? <span className="text-muted" aria-label="None">–</span> : formatMark(value));

interface Column { key: string; label: string; sort?: string; right?: boolean; staff?: boolean; /** Narrow screens show only the most important columns. */ className?: string; cell: (row: ResultRow) => ReactNode }
const COLUMNS: Column[] = [
  { key: "status", label: "Status", sort: "status", className: "hidden sm:table-cell", cell: (r) => <StatusBadge status={r.status} /> },
  { key: "score", label: "Final score", sort: "score", right: true, cell: (r) => <span className="font-semibold">{mark(r.score)}</span> },
  { key: "judge_a", label: "Judge A", sort: "judge_a", right: true, staff: true, className: "hidden md:table-cell", cell: (r) => mark(r.judge_a) },
  { key: "judge_b", label: "Judge B", sort: "judge_b", right: true, staff: true, className: "hidden md:table-cell", cell: (r) => mark(r.judge_b) },
  { key: "gap", label: "Gap", sort: "gap", right: true, staff: true, className: "hidden md:table-cell", cell: (r) => mark(r.gap) },
  { key: "by", label: "Decided by", staff: true, className: "hidden xl:table-cell", cell: (r) => (r.score === null ? <span className="text-[13px] text-muted">{r.reasons?.map((c) => REASON_TEXT[c] ?? c).join(" ")}</span> : <span className="whitespace-nowrap">{r.by_person ? "A person" : "The judges"}</span>) },
  { key: "uploaded", label: "Uploaded", sort: "uploaded", className: "hidden lg:table-cell", cell: (r) => <span className="nums whitespace-nowrap text-muted">{formatDate(r.uploaded_at)}</span> },
];

/** The choice stays in this browser. */
function useHidden(): [string[], (keys: string[]) => void] {
  const [hidden, setHidden] = useState<string[]>(() => {
    try { const saved: unknown = JSON.parse(localStorage.getItem("results-hidden") ?? "[]"); return Array.isArray(saved) ? saved.map(String) : []; } catch { return []; }
  });
  return [hidden, (keys) => {
    setHidden(keys);
    try { localStorage.setItem("results-hidden", JSON.stringify(keys)); } catch { /* Storage is blocked. It still applies to this page. */ }
  }];
}

export function ResultsPage() {
  const { me, hackathon } = usePage();
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const [text, setText] = useState(filters.search ?? "");
  const [hidden, setHidden] = useHidden();
  const viewer = me.role === "VIEWER";
  const board = filters.has === "score";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const size = ["50", "100"].includes(params.get("size") ?? "") ? params.get("size")! : "25";
  const list = useHackathonData<Results>(hackathon.id, `/results?${query(filters)}&page=${page}&page_size=${size}`, { refetchInterval: 5000, keepPrevious: true });
  const save = useMutation({ mutationFn: () => download(`/hackathons/${hackathon.id}/results/csv?${query(filters)}`) });

  const show = (next: Filters, more: Record<string, string> = {}) => setParams({ ...Object.fromEntries(new URLSearchParams(query(next))), ...(size !== "25" && { size }), ...more }, { replace: true });
  const sortBy = (sort: string) => {
    const same = filters.sort === sort;
    // Marks are most useful with the highest first.
    const first = ["score", "judge_a", "judge_b", "gap"].includes(sort);
    const down = same ? filters.descending !== "true" : first;
    show({ ...filters, sort, descending: down ? "true" : "" });
  };
  const all = COLUMNS.filter((c) => !(viewer && c.staff));
  const columns = all.filter((c) => !hidden.includes(c.key));
  const head = (label: string, sort?: string, right?: boolean, className?: string) => {
    const active = filters.sort === sort || (!filters.sort && sort === "team");
    const down = filters.descending === "true";
    const Icon = !active ? ArrowUpDown : down ? ArrowDown : ArrowUp;
    return (
      <th key={label} scope="col" aria-sort={active && sort ? (down ? "descending" : "ascending") : undefined} className={cn("sticky top-14 z-10 border-b bg-surface px-3 py-1 font-medium first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5", right && "text-right", className)}>
        {sort ? <button type="button" className={cn("inline-flex min-h-8 items-center gap-1 rounded-sm hover:text-text", active && "text-text")} onClick={() => sortBy(sort)}>{label}<Icon className="size-3.5 shrink-0" aria-hidden /></button> : label}
      </th>
    );
  };
  const extra = chosen(filters);
  const narrowed = Boolean(filters.status || filters.search || extra.length);

  return (
    <>
      <PageHeader title={board ? "Leaderboard" : "Results"}
        description={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span>{hackathon.name}{list.data?.rubric_version && `, rubric version ${list.data.rubric_version}`}</span>{list.data && (list.data.provisional ? <Badge tone="warning">Provisional</Badge> : <Badge tone="success">Published</Badge>)}</span>}
        action={
          <span className="flex flex-wrap gap-2">
            <Menu align="end" trigger={<Button><Columns3 aria-hidden />Columns</Button>}>
              <MenuLabel>Columns to show</MenuLabel>
              {all.map((c) => <MenuChoice key={c.key} checked={!hidden.includes(c.key)} onSelect={() => setHidden(hidden.includes(c.key) ? hidden.filter((k) => k !== c.key) : [...hidden, c.key])}>{c.label}</MenuChoice>)}
            </Menu>
            <Button loading={save.isPending} onClick={() => save.mutate()}><Download aria-hidden />Export CSV</Button>
          </span>
        } />
      <div className="mt-4 grid gap-3">
        {save.error && <Notice tone="danger" role="alert">{save.error.message}</Notice>}
        {list.data?.test_mode && <Notice tone="warning">Test mode. These scores do not come from real judges and can never be published.</Notice>}
        {list.data?.provisional && (viewer
          ? <Notice>Scores and ranks appear here after the results are published.</Notice>
          : <Notice>All scores and ranks are provisional. They can change until the results are published.</Notice>)}
        <div className="flex flex-wrap items-end gap-3">
          <Segmented legend="Show" value={board ? "board" : "all"} onChange={(next) => show(next === "board" ? LEADERBOARD : {})} options={[{ value: "all", label: "All projects" }, { value: "board", label: "Leaderboard" }]} />
          <form role="search" className="flex w-full items-end gap-2 sm:w-auto" onSubmit={(e) => { e.preventDefault(); show({ ...filters, search: text.trim() }); }}>
            <Field label="Team" className="min-w-0 flex-1 sm:w-56">{(f) => <Input {...f} type="search" maxLength={120} value={text} onChange={(e) => { setText(e.target.value); if (!e.target.value) show({ ...filters, search: "" }); }} />}</Field>
            <Button type="submit">Search</Button>
          </form>
          <Field label="Status" className="w-full sm:w-48">
            {(f) => (
              <Select {...f} value={statusOf(filters) ?? ""} onChange={(e) => show({ ...filters, status: e.target.value })}>
                <option value="">All</option>
                {STATUSES.filter((s) => !(viewer ? ["ON_HOLD", "FAILED", "DISQUALIFIED"] : ["NOT_RANKED"]).includes(s)).map((s) => <option key={s} value={s}>{words(s)}</option>)}
              </Select>
            )}
          </Field>
        </div>
        {extra.length > 0 && (
          <p className="flex flex-wrap items-center gap-2">Only: {extra.map((e) => <Badge key={e} tone="info">{e}</Badge>)}
            <Button size="sm" variant="ghost" onClick={() => show(Object.fromEntries(FILTERS.filter((n) => ["status", "search", "sort", "descending"].includes(n)).map((n) => [n, filters[n] ?? ""])))}><X aria-hidden />Show all</Button>
          </p>
        )}
      </div>
      <div className="mt-4 rounded-md border bg-surface shadow-sm">
        <Loaded query={list} label="Loading results">
          {({ items, total }) => items.length === 0 ? (
            <EmptyState icon={Trophy} title={narrowed ? "No project matches" : board ? "No final scores yet" : "No projects yet"}>
              {narrowed ? "Change the filters to see more." : board ? (viewer ? "The leaderboard appears after the results are published." : "Teams appear here as soon as they have a final score. Teams on hold or disqualified are never listed.") : "Projects appear here after they are uploaded."}
            </EmptyState>
          ) : (
            <>
              <table className="w-full border-separate border-spacing-0 text-left">
                <caption className="sr-only">{board ? "Leaderboard" : "Results"}</caption>
                <thead className="text-[13px] text-muted">
                  <tr>{head("Rank", "rank", true, "w-16")}{head("Team", "team")}{columns.map((c) => head(c.label, c.sort, c.right, c.className))}</tr>
                </thead>
                <tbody className="[&_td]:border-b [&_tr:last-child_td]:border-0">
                  {items.map((r) => (
                    <tr key={r.id} className="hover:bg-subtle">
                      <td className="nums py-2 pr-3 pl-4 text-right font-medium sm:pl-5">{r.rank ?? <span className="text-muted" aria-label="No rank">–</span>}</td>
                      <td className="px-3 py-2 wrap-anywhere">{viewer ? <span className="font-medium">{r.team_name}</span> : <Link className="font-medium text-primary underline underline-offset-3" to={`../projects/${r.id}`}>{r.team_name}</Link>}{!hidden.includes("status") && <span className="mt-1 block sm:hidden"><StatusBadge status={r.status} /></span>}</td>
                      {columns.map((c) => <td key={c.key} className={cn("nums px-3 py-2 last:pr-4 sm:last:pr-5", c.right && "text-right", c.className)}>{c.cell(r)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-2.5 text-muted">
                <span role="status">{plural(total, "project")}</span>
                <span className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2">Rows <Select className="h-8 w-20" value={size} onChange={(e) => show(filters, { size: e.target.value })}>{["25", "50", "100"].map((n) => <option key={n}>{n}</option>)}</Select></label>
                  {total > Number(size) && (
                    <>
                      <Button size="sm" disabled={page <= 1} onClick={() => show(filters, { page: String(page - 1) })}>Previous</Button>
                      <span className="nums">Page {page} of {Math.ceil(total / Number(size))}</span>
                      <Button size="sm" disabled={page * Number(size) >= total} onClick={() => show(filters, { page: String(page + 1) })}>Next</Button>
                    </>
                  )}
                </span>
              </div>
            </>
          )}
        </Loaded>
      </div>
    </>
  );
}
