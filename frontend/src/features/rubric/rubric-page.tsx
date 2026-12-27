import { useQuery } from "@tanstack/react-query";
import { ListChecks, Plus } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader } from "@/components/ui/section";
import { EmptyState, Notice } from "@/components/ui/states";
import { type Rubric, useChange, useHackathonData, useHackathons } from "@/features/hackathon/data";
import { ActivateRubric } from "@/features/rubric/activate-rubric";
import { RubricEditor } from "@/features/rubric/rubric-editor";
import { shortMark } from "@/features/rubric/rules";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { usePage } from "@/routes";

const STATUS = { DRAFT: ["Draft", "neutral"], ACTIVE: ["Active", "success"], ARCHIVED: ["Archived", "neutral"] } as const;

export function RubricText({ rubric }: { rubric: Rubric }) {
  return (
    <ol className="divide-y rounded-md border bg-surface shadow-sm">
      {rubric.criteria.map((c) => (
        <li key={c.id} className="px-5 py-4">
          <div className="flex items-baseline justify-between gap-4"><h2 className="min-w-0 text-base font-semibold break-words">{c.name || "No name yet"}</h2><span className="nums shrink-0 font-medium">{shortMark(c.max_marks)} marks</span></div>
          <p className="mt-1 break-words whitespace-pre-line">{c.description}</p>
          <dl className="mt-3 grid gap-3 text-[13px] md:grid-cols-3">
            {([["Low marks", c.low], ["Medium marks", c.medium], ["High marks", c.high]] as const).map(([name, value]) => <div key={name}><dt className="font-medium text-muted">{name}</dt><dd className="break-words whitespace-pre-line">{value}</dd></div>)}
          </dl>
        </li>
      ))}
    </ol>
  );
}

function NewVersion({ onCreate, busy, error, versions }: { onCreate: (copyFrom: string | null) => void; busy: boolean; error: Error | null; versions: Rubric[] }) {
  const { hackathon } = usePage();
  const list = useHackathons();
  const [source, setSource] = useState("");
  const [rubricId, setRubricId] = useState("");
  const other = useQuery({ queryKey: ["h", source, "/rubrics"], queryFn: () => api<Rubric[]>("GET", `/hackathons/${source}/rubrics`), enabled: Boolean(source) && source !== hackathon.id });
  const choices = source === hackathon.id ? versions : (other.data ?? []);
  return (
    <div className="grid gap-4">
      {error && <Notice tone="danger" role="alert">{error.message}</Notice>}
      <Field label="Start from">
        {(f) => (
          <Select {...f} value={source} onChange={(e) => { setSource(e.target.value); setRubricId(""); }}>
            <option value="">An empty rubric</option>
            {versions.length > 0 && <option value={hackathon.id}>This hackathon</option>}
            {list.data?.items.filter((h) => h.id !== hackathon.id).map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </Select>
        )}
      </Field>
      {source && (
        <Field label="Version to copy" hint={other.isSuccess && !choices.length ? "That hackathon has no rubric yet." : "The copy is independent. The original does not change."}>
          {(f) => <Select {...f} value={rubricId} onChange={(e) => setRubricId(e.target.value)}><option value="">Choose</option>{choices.map((r) => <option key={r.id} value={r.id}>Version {r.version} ({STATUS[r.status][0].toLowerCase()}, {shortMark(r.total)} marks)</option>)}</Select>}
        </Field>
      )}
      <Button variant="primary" className="justify-self-end" loading={busy} disabled={Boolean(source) && !rubricId} onClick={() => onCreate(rubricId || null)}>Create draft</Button>
    </div>
  );
}

export function RubricPage() {
  const { me, hackathon } = usePage();
  const isAdmin = me.role === "ADMIN";
  const [query, setQuery] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const rubrics = useHackathonData<Rubric[]>(hackathon.id, "/rubrics");
  const create = useChange(hackathon.id, (copyFrom: string | null) => api<Rubric>("POST", `/hackathons/${hackathon.id}/rubrics`, { copy_from: copyFrom }), (made) => {
    setCreating(false);
    setQuery({ version: String(made.version) });
  });
  const canCreate = isAdmin && hackathon.status !== "PUBLISHED";
  const newButton = canCreate && <Button onClick={() => { create.reset(); setCreating(true); }}><Plus aria-hidden />New version</Button>;
  return (
    <>
      <PageHeader title="Rubric" description={isAdmin ? "What the judges mark, and for how many marks. Each hackathon has its own." : "What the judges mark in this hackathon."} action={newButton} />
      <div className="mt-5">
        <Loaded query={rubrics} label="Loading the rubric">
          {(all) => {
            const shown = all.find((r) => String(r.version) === query.get("version")) ?? all.find((r) => r.status === "ACTIVE") ?? all[0];
            if (!shown) return <div className="rounded-md border bg-surface shadow-sm"><EmptyState icon={ListChecks} title="No rubric yet">{isAdmin ? "Create one, or copy it from another hackathon." : "It appears here when an Admin activates it."}</EmptyState></div>;
            const editable = canCreate && !shown.used && shown.status !== "ARCHIVED";
            const [label, tone] = STATUS[shown.status];
            return (
              <div className="grid gap-4">
                <div className="flex flex-wrap items-end gap-3">
                  {all.length > 1 && (
                    <Field label="Version" className="w-full sm:w-64">
                      {(f) => <Select {...f} value={shown.version} onChange={(e) => setQuery({ version: e.target.value })}>{all.map((r) => <option key={r.id} value={r.version}>Version {r.version} ({STATUS[r.status][0].toLowerCase()})</option>)}</Select>}
                    </Field>
                  )}
                  <p className="flex min-h-9 flex-wrap items-center gap-2 text-muted">{all.length === 1 && <span className="font-medium text-text">Version {shown.version}</span>}<Badge tone={tone}>{label}</Badge>Last changed {formatDate(shown.updated_at)}</p>
                </div>
                {shown.used && isAdmin && <Notice>This version was used for marking, so it cannot change.</Notice>}
                {canCreate && shown.status === "ARCHIVED" && !shown.problems.length && <div><ActivateRubric rubric={shown} hasActive={all.some((r) => r.status === "ACTIVE")} /></div>}
                {editable ? <RubricEditor key={shown.id} rubric={shown} hasActive={all.some((r) => r.status === "ACTIVE" && r.id !== shown.id)} /> : <RubricText rubric={shown} />}
              </div>
            );
          }}
        </Loaded>
      </div>
      <Dialog open={creating} onOpenChange={setCreating} title="New rubric version" description="It starts as a draft. Nothing changes for the judges until you activate it.">
        <NewVersion versions={rubrics.data ?? []} busy={create.isPending} error={create.error} onCreate={(from) => create.mutate(from)} />
      </Dialog>
    </>
  );
}
