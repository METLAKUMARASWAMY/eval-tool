import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { Panel } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import { type Evaluation, type Plan, type Queue, useChange, useHackathonData } from "@/features/hackathon/data";
import { api } from "@/lib/api";
import { formatDate, formatUsd, plural } from "@/lib/format";
import { usePage } from "@/routes";

const count = (n: number) => n.toLocaleString("en");

/** The most it can use, so nobody is surprised. */
export function PlanTable({ plan, twoRounds }: { plan: Plan; twoRounds: boolean }) {
  return (
    <dl className="nums grid gap-x-4 gap-y-1.5 sm:grid-cols-[auto_minmax(0,1fr)]">
      <dt className="text-muted">Projects</dt><dd className="font-medium">{count(plan.projects)}</dd>
      <dt className="text-muted">One round, at most</dt><dd className="font-medium">{count(plan.tokens)} tokens, {formatUsd(plan.cost)}</dd>
      {twoRounds && <><dt className="text-muted">If all need round 2</dt><dd className="font-medium">{count(plan.tokens_two_rounds)} tokens, {formatUsd(plan.cost_two_rounds)}</dd></>}
    </dl>
  );
}

export const money = (text: string) => {
  const clean = text.trim();
  if (!clean) return null;
  const value = Number(clean);
  return /^\d+(\.\d{1,2})?$/.test(clean) && value > 0 && value <= 100_000 ? value : undefined;
};

export function BudgetField({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  return (
    <Field label="Most it may cost, in US dollars (optional)" hint="Before a project could go over it, the evaluation stops and waits for you." error={money(value) === undefined ? "Enter an amount like 5 or 2.50" : undefined}>
      {(f) => <Input {...f} inputMode="decimal" autoComplete="off" className="nums max-w-40" value={value} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

const PAUSED = {
  BUDGET: "The next project could go over the budget. Nothing more is sent until you raise or remove it.",
  JUDGE_SETUP: "A judge cannot be used. Ask the person who runs the server to fix it, then continue.",
  JUDGES_CHANGED: "The judges in the server settings changed. One hackathon must use the same judges for every project. Put the old settings back, then continue.",
};

export function EvaluationPanel({ queue }: { queue: Queue }) {
  const { hackathon } = usePage();
  const path = `/hackathons/${hackathon.id}/evaluation`;
  const evaluation = useHackathonData<Evaluation>(hackathon.id, "/evaluation", { refetchInterval: 3000 });
  const [asking, setAsking] = useState<"start" | "budget" | null>(null);
  const [budget, setBudget] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const cancel = useChange(hackathon.id, () => api("POST", `${path}/cancel`), () => setCancelling(false));
  const close = () => { setAsking(null); send.reset(); };
  const send = useChange(hackathon.id, (projects: number | null) => (projects === null
    ? api("PUT", `${path}/budget`, { max_budget_usd: money(budget) })
    : api("POST", path, { projects, max_budget_usd: money(budget) })), () => setAsking(null));
  const goOn = useChange(hackathon.id, () => api("POST", `${path}/continue`));
  const n = (...names: (keyof Queue["projects"])[]) => names.reduce((sum, name) => sum + (queue.projects[name] ?? 0), 0);

  return (
    <Loaded query={evaluation} label="Loading the evaluation">
      {(data) => {
        const ready = queue.blockers.length === 0 && data.plan.projects > 0;
        const setup = <p className="text-[13px] text-muted">{data.judges.map((j) => `Judge ${j.judge}: ${j.model}`).join(". ")}. {data.reevaluation_round ? "If they are more than 5 marks apart, both mark the project a second time." : "If they are more than 5 marks apart, a person decides. There is no second round."}</p>;
        const near = data.limits.filter((l) => l.used >= l.limit * 0.8);
        return (
          <Panel title="Evaluation" action={!data.started_at ? !hackathon.is_calibration && <Button variant="primary" disabled={!ready} onClick={() => { setBudget(""); setAsking("start"); }}>Start evaluation</Button>
            : <span className="flex flex-wrap gap-2"><Button size="sm" onClick={() => { setBudget(data.max_budget_usd?.toString() ?? ""); setAsking("budget"); }}>Change budget</Button>{!hackathon.is_calibration && n("QUEUED", "EVALUATING", "VERIFYING") > 0 && <Button size="sm" onClick={() => setCancelling(true)}>Cancel evaluation</Button>}</span>}>
            <div className="grid gap-4">
              {data.mode !== "live" && <Notice tone="warning">Test mode. {data.mode === "fake" && "A fake server on this computer plays both judges, and no code is sent anywhere. "}The scores are not real and cannot be published.</Notice>}
              {data.paused && (
                <Notice tone="danger" role="alert">
                  <p className="font-medium">The evaluation has stopped.</p>
                  <p>{PAUSED[data.paused]}</p>
                  {data.paused === "JUDGE_SETUP" && data.paused_detail && <p>{data.paused_detail}</p>}
                  {goOn.error && <p>{goOn.error.message}</p>}
                  {data.paused !== "BUDGET" && <Button size="sm" className="mt-2" loading={goOn.isPending} onClick={() => goOn.mutate()}>Continue</Button>}
                </Notice>
              )}
              {!data.paused && data.budget_warning && <Notice tone="warning">{formatUsd(data.spent_usd)} of the budget of {formatUsd(data.max_budget_usd!)} is used, which is 80% or more. The evaluation stops before it goes over.</Notice>}
              {near.map((l) => <Notice key={l.judge + l.window} tone="warning">Judge {l.judge} has used {count(l.used)} of {count(l.limit)} tokens for this {l.window}. {l.used >= l.limit ? "It waits and continues by itself." : "At the limit it waits and continues by itself."}</Notice>)}
              {!data.started_at ? (
                <>
                  <p>{hackathon.is_calibration ? "Start a run on the Calibration page of this set." : ready ? `${plural(data.plan.projects, "project is", "projects are")} ready. Nothing is sent to the judges until you start.` : queue.blockers.length ? "It can start when everything below is done." : n("AUTO_FINALISED", "MANUALLY_FINALISED", "NEEDS_REVIEW") ? <>No project waits for the judges. <Link className="text-primary underline underline-offset-3" to="../results">See the results so far</Link></> : "No project is ready to be evaluated."}</p>
                  {setup}
                </>
              ) : (
                <>
                  <dl className="nums flex flex-wrap gap-x-8 gap-y-3">
                    {([["Waiting", n("QUEUED")], ["With the judges", n("EVALUATING", "VERIFYING")], ["Auto-finalised", n("AUTO_FINALISED")], ["Needs review", n("NEEDS_REVIEW")], ["On hold", n("ON_HOLD")]] as const).map(([name, value]) => <div key={name}><dt className="text-muted">{name}</dt><dd className="text-xl font-semibold">{value}</dd></div>)}
                  </dl>
                  <p className="nums">Used so far: {count(data.spent_tokens)} tokens, {formatUsd(data.spent_usd)}{data.max_budget_usd !== null && ` of ${formatUsd(data.max_budget_usd)}`}. <span className="text-muted">Started {formatDate(data.started_at)}</span></p>
                  {setup}
                  <p><Link className="text-primary underline underline-offset-3" to={hackathon.is_calibration ? "../calibration" : "../results"}>{hackathon.is_calibration ? "Open the Calibration page" : "See the scores on the Results page"}</Link></p>
                </>
              )}
            </div>
            <ConfirmDialog open={cancelling} onClose={() => { setCancelling(false); cancel.reset(); }} title="Cancel this evaluation?" confirm="Cancel evaluation" keep="Keep going" danger busy={cancel.isPending} error={cancel.error} onConfirm={() => cancel.mutate()}>
              {plural(n("QUEUED", "EVALUATING", "VERIFYING"), "project is", "projects are")} not finished. Nothing more is sent to the judges, except that a project they are marking right now gets its answers. Results that are finished stay. You can start the evaluation again later for the projects that still wait.
            </ConfirmDialog>
            <Dialog open={asking !== null} onOpenChange={(open) => !open && close()} title={asking === "budget" ? "Change the budget" : "Start the evaluation?"}
              description={asking === "budget" ? `Used so far: ${formatUsd(data.spent_usd)}` : `Both judges mark ${plural(data.plan.projects, "project")}. Real use is normally lower than these numbers.`}
              footer={<><Button disabled={send.isPending} onClick={close}>Cancel</Button><Button variant="primary" loading={send.isPending} disabled={money(budget) === undefined} onClick={() => send.mutate(asking === "budget" ? null : data.plan.projects)}>{asking === "budget" ? "Save budget" : "Start"}</Button></>}>
              <div className="grid gap-4">
                {send.error && <Notice tone="danger" role="alert">{send.error.message}</Notice>}
                {asking === "start" && <PlanTable plan={data.plan} twoRounds={data.reevaluation_round} />}
                <BudgetField value={budget} onChange={setBudget} />
              </div>
            </Dialog>
          </Panel>
        );
      }}
    </Loaded>
  );
}
