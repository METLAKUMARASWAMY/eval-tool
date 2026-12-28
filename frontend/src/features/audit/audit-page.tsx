import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { FileClock } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader, Panel } from "@/components/ui/section";
import { EmptyState, Notice } from "@/components/ui/states";
import { ACTIONS, actionLabel, fieldLabel } from "@/features/audit/actions";
import { type Page, useHackathons } from "@/features/hackathon/data";
import { api } from "@/lib/api";
import { formatDate, plural } from "@/lib/format";

type Values = Record<string, unknown> | null;
interface Entry { id: number; at: string; actor_id: string | null; actor_name: string | null; action: string; entity: string; entity_id: string | null; hackathon_name: string | null; before: Values; after: Values; reason: string | null }
export interface Check { intact: boolean; entries: number; problems: { kind: "CHANGED" | "GAP" | "END"; entry_id: number }[]; last_hash: string; note_matches: boolean | null }

const PROBLEM = {
  CHANGED: (id: number) => `Entry ${id} was changed after it was written.`,
  GAP: (id: number) => `Something directly before entry ${id} was deleted or replaced.`,
  END: (id: number) => (id ? `Entries after ${id}, the newest ones, were deleted or replaced.` : "All entries were deleted."),
};

function Integrity() {
  const [entry, setEntry] = useState("");
  const [code, setCode] = useState("");
  const filled = Boolean(entry.trim() || code.trim());
  const valid = /^\d{1,15}$/.test(entry.trim()) && /^[0-9a-f]{64}$/.test(code.trim());
  const check = useMutation({ mutationFn: () => api<Check>("GET", `/audit/verify${filled ? `?entry=${entry.trim()}&code=${code.trim()}` : ""}`) });
  const result = check.data;
  const submit = (event: FormEvent) => { event.preventDefault(); if (!filled || valid) check.mutate(); };
  return (
    <Panel title="Is the log complete and unchanged?" description="Every entry is sealed together with the one before it. The check calculates all seals again.">
      <form className="grid gap-4" onSubmit={submit}>
        {check.error && <Notice tone="danger" role="alert">{check.error.message}</Notice>}
        {result && (result.intact ? (
          <Notice tone="success" role="status">
            <p className="font-medium">No changed or deleted entries. {plural(result.entries, "entry", "entries")} checked.</p>
            {result.note_matches && <p>Your saved code is still correct.</p>}
          </Notice>
        ) : (
          <Notice tone="danger" role="alert">
            <p className="font-medium">The log was changed. Do not trust it until you know why.</p>
            <ul className="list-disc pl-5">{result.problems.map((p) => <li key={p.kind + p.entry_id}>{PROBLEM[p.kind](p.entry_id)}</li>)}</ul>
            {result.note_matches === false && <p>Your saved code does not match any more. Something up to that entry was changed.</p>}
          </Notice>
        ))}
        {result?.intact && (
          <div className="rounded-md bg-subtle px-4 py-3">
            <p>Save these two values outside this app, for example in an email to yourself. With them you can later find even a change by someone who controls the whole database.</p>
            <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]"><dt className="text-muted">Number of entries</dt><dd className="nums font-medium">{result.entries}</dd><dt className="text-muted">Code</dt><dd className="font-mono text-xs leading-5 break-all" data-testid="audit-code">{result.last_hash}</dd></dl>
          </div>
        )}
        <details>
          <summary className="cursor-pointer font-medium">Compare with values you saved earlier</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <Field label="Number of entries">{(f) => <Input {...f} inputMode="numeric" autoComplete="off" value={entry} onChange={(e) => setEntry(e.target.value)} />}</Field>
            <Field label="Code" error={filled && !valid ? "Enter the number and the whole code of 64 characters." : undefined}>{(f) => <Input {...f} autoComplete="off" className="font-mono text-xs" value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
          </div>
        </details>
        <Button type="submit" variant="primary" className="justify-self-start" loading={check.isPending} disabled={filled && !valid}>Check the log</Button>
      </form>
    </Panel>
  );
}

const show = (value: unknown): string => (value === null || value === undefined || value === "" ? "none" : typeof value === "object" ? JSON.stringify(value, null, 2) : String(value));

function Details({ entry }: { entry: Entry }) {
  const names = [...new Set([...Object.keys(entry.before ?? {}), ...Object.keys(entry.after ?? {})])];
  if (!names.length && !entry.reason) return null;
  return (
    <details className="mt-1 text-[13px]">
      <summary className="cursor-pointer text-primary">Details</summary>
      <dl className="mt-2 grid gap-2">
        {entry.reason && <div><dt className="text-muted">Reason</dt><dd className="wrap-anywhere whitespace-pre-line">{entry.reason}</dd></div>}
        {names.map((name) => (
          <div key={name}>
            <dt className="text-muted">{fieldLabel(name)}</dt>
            <dd className="grid gap-1">
              {entry.before && <pre className="max-h-60 overflow-auto rounded-sm bg-subtle px-2 py-1 font-mono text-xs whitespace-pre-wrap wrap-anywhere" tabIndex={0}><span className="text-muted">Before: </span>{show(entry.before[name])}</pre>}
              {entry.after && <pre className="max-h-60 overflow-auto rounded-sm bg-subtle px-2 py-1 font-mono text-xs whitespace-pre-wrap wrap-anywhere" tabIndex={0}>{entry.before && <span className="text-muted">After: </span>}{show(entry.after[name])}</pre>}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

const NAMES = ["action", "hackathon_id", "person", "since", "until"] as const;

export function AuditPage() {
  const [params, setParams] = useSearchParams();
  const hackathons = useHackathons();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const chosen = Object.fromEntries(NAMES.map((n) => [n, params.get(n) ?? ""])) as Record<(typeof NAMES)[number], string>;
  const [person, setPerson] = useState(chosen.person);
  const query = new URLSearchParams([...NAMES.filter((n) => chosen[n]).map((n) => [n, chosen[n]]), ["page", String(page)]]).toString();
  const list = useQuery({ queryKey: ["audit", query], queryFn: () => api<Page<Entry>>("GET", `/audit?${query}`), placeholderData: keepPreviousData });
  const go = (change: Partial<typeof chosen> & { page?: string }) => setParams(Object.fromEntries(Object.entries({ ...chosen, ...change }).filter(([, v]) => v)), { replace: true });
  return (
    <>
      <PageHeader title="Audit log" description="Who did what, and when. Nobody can change or delete an entry in this app." />
      <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5">
        <Integrity />
        <form role="search" className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_10rem_10rem_auto]" onSubmit={(e) => { e.preventDefault(); go({ person: person.trim() }); }}>
          <Field label="Action">{(f) => <Select {...f} value={chosen.action} onChange={(e) => go({ action: e.target.value })}><option value="">All</option>{Object.entries(ACTIONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select>}</Field>
          <Field label="Hackathon">{(f) => <Select {...f} value={chosen.hackathon_id} onChange={(e) => go({ hackathon_id: e.target.value })}><option value="">All</option>{hackathons.data?.items.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</Select>}</Field>
          <Field label="Person">{(f) => <Input {...f} type="search" maxLength={120} placeholder="Name or email" value={person} onChange={(e) => { setPerson(e.target.value); if (!e.target.value) go({ person: "" }); }} />}</Field>
          <Field label="From (UTC)">{(f) => <Input {...f} type="date" value={chosen.since} onChange={(e) => go({ since: e.target.value })} />}</Field>
          <Field label="To (UTC)">{(f) => <Input {...f} type="date" value={chosen.until} onChange={(e) => go({ until: e.target.value })} />}</Field>
          <Button type="submit">Search</Button>
        </form>
        <div className="rounded-md border bg-surface shadow-sm">
          <Loaded query={list} label="Loading the audit log">
            {({ items, total, page_size }) => items.length === 0 ? <EmptyState icon={FileClock} title="No entry matches">Change the filters to see more.</EmptyState> : (
              <>
                <ul className="divide-y">
                  {items.map((e) => (
                    <li key={e.id} className="grid gap-x-4 px-5 py-3 md:grid-cols-[4rem_10rem_minmax(0,1fr)]">
                      <span className="nums text-[13px] text-muted"><span className="sr-only">Entry </span>{e.id}</span>
                      <span className="nums text-[13px] text-muted">{formatDate(e.at)}</span>
                      <div className="min-w-0">
                        <p className="wrap-anywhere"><span className="font-medium">{actionLabel(e.action)}</span>{typeof e.after?.team === "string" && `: ${e.after.team}`}</p>
                        <p className="text-[13px] wrap-anywhere text-muted">{e.actor_name ?? (e.action === "LOGIN_FAILED" ? "Not signed in" : "The server")}{e.hackathon_name && `, ${e.hackathon_name}`}</p>
                        <Details entry={e} />
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center justify-between gap-3 border-t px-5 py-2.5 text-muted">
                  <span role="status">{plural(total, "entry", "entries")}</span>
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
      </div>
    </>
  );
}
