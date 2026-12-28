import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { Panel } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import { CompareAgain, mustConfirm } from "@/features/hackathon/compare-again";
import { PlanTable } from "@/features/evaluation/evaluation-panel";
import { type Plan, useChange, useHackathonData } from "@/features/hackathon/data";
import { ProblemEditor, useProblemCheck } from "@/features/problem/problem-editor";
import { type Problem, type ProblemValue, problemWith } from "@/features/problem/types";
import { api } from "@/lib/api";
import { plural } from "@/lib/format";
import { usePage } from "@/routes";

const SHORTEST = 30;

interface More { projects?: number; reason?: string; compare_again?: true }

function Editor({ saved }: { saved: Problem }) {
  const { hackathon } = usePage();
  const start: ProblemValue = { text: saved.text, files: saved.files.map((f) => f.id), starterFrom: null, confirmed: false };
  const [value, setValue] = useState(start);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [reason, setReason] = useState("");
  const check = useProblemCheck(value.text, hackathon.id);
  // What to send again after the Admin agreed that all projects are compared again.
  const [again, setAgain] = useState<More | null>(null);
  const save = useChange(hackathon.id, (more: More) =>
    api<Problem>("PUT", `/hackathons/${hackathon.id}/problem`, { text: value.text, files: value.files, starter_from: value.starterFrom, confirmed: value.confirmed, ...more }), () => { setPlan(null); setAgain(null); });
  const send = (more: More) => save.mutate(more, { onError: (e) => { if (mustConfirm(e)) { setPlan(null); setAgain(more); } } });
  const dirty = value.text !== start.text || value.starterFrom !== null || value.files.join() !== start.files.join();
  const submit = () => {
    const problem = problemWith(value, check.data);
    setError(problem);
    if (problem) return;
    if (check.data?.plan) setPlan(check.data.plan); else send({});
  };
  const missing = SHORTEST - reason.trim().length;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {save.error && !plan && !again && <Notice tone="danger" role="alert">{save.error.message}</Notice>}
      <ProblemEditor value={value} onChange={(next) => { setValue(next); setError(""); }} check={check.data} saved={saved.files} error={error || undefined} rows={14} />
      {dirty && check.data?.plan && <Notice tone="warning">The evaluation has started. If you save this text, it becomes version {saved.version + 1}, and {plural(check.data.plan.projects, "project is", "projects are")} evaluated again.</Notice>}
      <Button variant="primary" className="justify-self-start" disabled={!dirty || !check.isCurrent || value.reading} loading={save.isPending && !plan} onClick={submit}>Save problem statement</Button>
      <Dialog open={plan !== null} onOpenChange={(open) => { if (!open) { setPlan(null); save.reset(); } }} title="Evaluate all projects again?" description="The judges have already read the old text. Versions are never mixed, so all clean projects start again from round 1. The old results and all reviews by people are kept but no longer count.">
        {plan && (
          <div className="grid gap-4">
            {save.error && <Notice tone="danger" role="alert">{save.error.message}</Notice>}
            <PlanTable plan={plan} twoRounds={plan.cost_two_rounds > plan.cost} />
            <Field label="Why does the problem statement change?" hint={missing > 0 ? `Write at least ${SHORTEST} characters. ${missing} more to go.` : "It is saved in the audit log."}>{(f) => <Textarea {...f} rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
            <div className="flex flex-wrap justify-end gap-2">
              <Button disabled={save.isPending} onClick={() => { setPlan(null); save.reset(); }}>Cancel</Button>
              <Button variant="danger" loading={save.isPending} disabled={missing > 0} onClick={() => send({ projects: plan.projects, reason: reason.trim() })}>Save and evaluate {plural(plan.projects, "project")} again</Button>
            </div>
          </div>
        )}
      </Dialog>
      <CompareAgain open={again !== null} onClose={() => { setAgain(null); save.reset(); }} confirm="Use this starter code" busy={save.isPending} error={mustConfirm(save.error) ? null : save.error} onConfirm={() => send({ ...again, compare_again: true })} />
    </div>
  );
}

/** On the Setup page. Only for Admins. */
export function ProblemPanel() {
  const { hackathon } = usePage();
  const problem = useHackathonData<Problem>(hackathon.id, "/problem");
  return (
    <Panel title="Problem statement" description="What the teams were asked to build.">
      <Loaded query={problem} label="Loading the problem statement">
        {(data) => hackathon.status === "PUBLISHED" ? <p className="text-muted">The results are published, so the problem statement cannot change.</p>
          // After saving, start again from what is saved now.
          : <Editor key={`${data.version}-${data.saved_at}-${data.files.map((f) => f.id).join()}`} saved={data} />}
      </Loaded>
    </Panel>
  );
}
