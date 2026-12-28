import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader, Panel } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import { BudgetField, PlanTable, money } from "@/features/evaluation/evaluation-panel";
import { type Plan, useChange, useHackathonData } from "@/features/hackathon/data";
import { REASON_TEXT, type ReasonCode } from "@/features/review/types";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatUsd, plural } from "@/lib/format";
import { formatMark } from "@/lib/marks";
import { usePage } from "@/routes";

interface Metrics { compared: number; mean_error: number | null; error_met: boolean | null; within_5: number | null; within_met: boolean | null; signed_error: number | null; spearman: number | null; spearman_met: boolean | null }
interface Run { number: number; state: "RUNNING" | "DONE" | "STOPPED"; mode: string; label: string | null; judge_a: string; judge_b: string; rubric_version: number; projects: number; repeat: number; done: number; started_at: string; finished_at: string | null }
interface Report { app: Metrics; judge_a: Metrics; judge_b: Metrics; results: number; without_score: number; projects: { team_name: string; human_score: number; final: (number | null)[]; judge_a: (number | null)[]; judge_b: (number | null)[]; reasons: ReasonCode[] }[] }
export interface Calibration { samples: { id: string; team_name: string; human_score: number | null }[]; blockers: string[]; min_projects: number; repeats: number; plan: Plan; spent_usd: number; max_budget_usd: number | null; runs: Run[]; run: Run | null; report: Report | null }

const SCORE = /^(100(\.0)?|\d{1,2}(\.\d)?)$/;

function HumanScores({ data, locked }: { data: Calibration; locked: boolean }) {
  const { hackathon } = usePage();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const save = useChange(hackathon.id, (scores: { submission_id: string; human_score: number }[]) => api("PUT", `/hackathons/${hackathon.id}/calibration/scores`, { scores }), () => setTyped({}));
  const value = (s: Calibration["samples"][number]) => typed[s.id] ?? (s.human_score === null ? "" : String(s.human_score));
  const changed = data.samples.filter((s) => typed[s.id] !== undefined && typed[s.id]!.trim() !== (s.human_score === null ? "" : String(s.human_score)));
  const wrong = changed.filter((s) => !SCORE.test(typed[s.id]!.trim()));
  return (
    <Panel title="Human scores" flush description="The total from 0 to 100 that people gave, with the same rubric. Enter them before you look at any result of the app.">
      {save.error && <Notice tone="danger" role="alert" className="mx-5 mb-3">{save.error.message}</Notice>}
      {data.samples.length === 0 ? <p className="px-5 pb-5 text-muted">Projects appear here after they are uploaded and prepared.</p> : (
        <form noValidate onSubmit={(e) => { e.preventDefault(); if (changed.length && !wrong.length) save.mutate(changed.map((s) => ({ submission_id: s.id, human_score: Number(typed[s.id]) }))); }}>
          <ul className="divide-y border-t">
            {data.samples.map((s) => {
              const bad = wrong.includes(s);
              return (
                <li key={s.id} className="flex items-center gap-3 px-5 py-2">
                  <label htmlFor={`human-${s.id}`} className="min-w-0 flex-1 wrap-anywhere">{s.team_name}</label>
                  {bad && <span id={`human-${s.id}-error`} className="text-[13px] text-danger">0 to 100, one decimal place</span>}
                  <Input id={`human-${s.id}`} inputMode="decimal" autoComplete="off" disabled={locked} className="nums w-20 shrink-0 text-right" aria-invalid={bad || undefined} aria-describedby={bad ? `human-${s.id}-error` : undefined} value={value(s)} onChange={(e) => setTyped({ ...typed, [s.id]: e.target.value })} />
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3">
            <span className="text-[13px] text-muted">{locked ? "They cannot change during a run." : "Every change is in the audit log. Finished runs keep the scores they were compared with."}</span>
            <Button type="submit" disabled={locked || !changed.length || wrong.length > 0} loading={save.isPending}>Save scores</Button>
          </div>
        </form>
      )}
    </Panel>
  );
}

const Target = ({ met }: { met: boolean | null }) => (met === null ? null : met ? <Badge tone="success">Target met</Badge> : <Badge tone="danger">Target missed</Badge>);

function MetricsTable({ report }: { report: Report }) {
  const parts = [["The app", report.app], ["Judge A alone", report.judge_a], ["Judge B alone", report.judge_b]] as const;
  const number = (value: number | null, unit = "", sign = false) => (value === null ? "Not enough data" : `${sign && value > 0 ? "+" : ""}${value.toFixed(2)}${unit}`);
  const rows = [
    { name: "Average distance from the human score", target: "5 marks or less", cell: (m: Metrics) => <>{number(m.mean_error)} <Target met={m.error_met} /></> },
    { name: "Within 5 marks of the human score", target: "80% or more", cell: (m: Metrics) => <>{m.within_5 === null ? "Not enough data" : `${m.within_5.toFixed(1)}%`} <Target met={m.within_met} /></> },
    { name: "Same order of projects (Spearman)", target: "0.7 or more", cell: (m: Metrics) => <>{number(m.spearman)} <Target met={m.spearman_met} /></> },
    { name: "Average difference, with direction", target: "Above 0 is too generous, below 0 too strict", cell: (m: Metrics) => number(m.signed_error, "", true) },
    { name: "Results compared", target: `of ${report.results}`, cell: (m: Metrics) => m.compared },
  ];
  return (
    <div className="-mx-5 overflow-x-auto border-y" tabIndex={0} role="region" aria-label="Accuracy numbers">
      <table className="nums w-full text-left">
        <thead className="border-b bg-subtle text-[13px] text-muted"><tr><th scope="col" className="min-w-52 px-3 py-2 pl-5 font-medium">Number</th>{parts.map(([name]) => <th key={name} scope="col" className="min-w-36 px-3 py-2 font-medium last:pr-5">{name}</th>)}</tr></thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.name}><th scope="row" className="px-3 py-2.5 pl-5 font-medium">{r.name}<span className="block text-[13px] font-normal text-muted">{r.target}</span></th>
              {parts.map(([name, m]) => <td key={name} className="px-3 py-2.5 align-top last:pr-5"><span className="flex flex-wrap items-center gap-2 font-medium">{r.cell(m)}</span></td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const marks = (values: (number | null)[]) => values.map((v) => (v === null ? "none" : formatMark(v))).join(", ");

function RunReport({ run, report }: { run: Run; report: Report }) {
  return (
    <Panel title={`Results of run ${run.number}`} description={`${plural(run.projects, "project")}, each marked 3 times with rubric version ${run.rubric_version}. Finished ${formatDate(run.finished_at!)}`}
      action={run.label && <Badge tone="warning">{run.label}</Badge>}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {run.label && <Notice tone="warning"><p className="font-medium">{run.label}.</p><p>{run.mode === "fake" ? "A fake server played both judges. These numbers say nothing about how good the real judges are." : "Cheaper test models played the judges."}</p></Notice>}
        <MetricsTable report={report} />
        {report.without_score > 0 && <Notice tone="warning">{report.without_score} of {report.results} results have no automatic score, because a person would have to decide. They are not part of the numbers for the app, so look at them as well.</Notice>}
        <details className="rounded-md border">
          <summary className="cursor-pointer px-3 py-2 font-medium">Every project and repeat</summary>
          <div className="overflow-x-auto border-t" tabIndex={0} role="region" aria-label="Every project and repeat">
            <table className="nums w-full text-left text-[13px]">
              <thead className="border-b text-muted"><tr>{["Project", "Human", "The app", "Judge A", "Judge B"].map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y">
                {report.projects.map((p) => (
                  <tr key={p.team_name}><th scope="row" className="min-w-40 px-3 py-2 font-medium wrap-anywhere">{p.team_name}{p.reasons.map((r) => <span key={r} className="block font-normal text-muted">{REASON_TEXT[r] ?? r}</span>)}</th>
                    <td className="px-3 py-2">{formatMark(p.human_score)}</td>{[p.final, p.judge_a, p.judge_b].map((v, i) => <td key={i} className="px-3 py-2 whitespace-nowrap">{marks(v)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <p className="text-[13px] text-muted">The order of projects uses the average of each project. All other numbers use every repeat. Judge A: {run.judge_a}. Judge B: {run.judge_b}.</p>
      </div>
    </Panel>
  );
}

export function CalibrationPage() {
  const { hackathon } = usePage();
  const [params, setParams] = useSearchParams();
  const [asking, setAsking] = useState<"start" | "stop" | null>(null);
  const [budget, setBudget] = useState("");
  const chosen = params.get("run");
  const path = `/hackathons/${hackathon.id}/calibration`;
  const query = useHackathonData<Calibration>(hackathon.id, `/calibration${chosen ? `?run=${encodeURIComponent(chosen)}` : ""}`, { refetchInterval: 3000, keepPrevious: true });
  const start = useChange(hackathon.id, (projects: number) => api("POST", path, { projects, max_budget_usd: money(budget) }), () => { setAsking(null); setParams({}); });
  const stop = useChange(hackathon.id, () => api("POST", `${path}/stop`), () => setAsking(null));
  const close = () => { setAsking(null); start.reset(); stop.reset(); };
  return (
    <Loaded query={query} label="Loading the calibration" page>
      {(data) => {
        const running = data.runs.find((r) => r.state === "RUNNING");
        const total = running ? running.projects * data.repeats : 0;
        return (
          <>
            <PageHeader title="Calibration" description={hackathon.name}
              action={running ? <Button variant="danger" onClick={() => setAsking("stop")}>Stop this run</Button>
                : <Button variant="primary" disabled={data.blockers.length > 0} onClick={() => { setBudget(data.max_budget_usd?.toString() ?? ""); setAsking("start"); }}>Start a run</Button>} />
            <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5">
              {running && (
                <Panel title={`Run ${running.number} is going on`} description={`Repeat ${running.repeat} of ${data.repeats}. ${running.done} of ${total} results`} action={running.label && <Badge tone="warning">{running.label}</Badge>}>
                  <div role="progressbar" aria-label="Results of this run" aria-valuenow={running.done} aria-valuemin={0} aria-valuemax={total} className="h-2 overflow-hidden rounded-full bg-primary-soft"><div className="h-full rounded-full bg-primary" style={{ width: `${(running.done / total) * 100}%` }} /></div>
                  <p className="mt-3 text-muted">The numbers appear when all repeats are done, never from a part of them. If nothing moves, look at the <Link className="text-primary underline underline-offset-3" to="../queue">Queue</Link>.</p>
                </Panel>
              )}
              {!running && data.blockers.length > 0 && (
                <Panel title="Before a run can start">
                  <ul className="list-disc space-y-1 pl-5">{data.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
                  <p className="mt-3 text-muted">First activate the <Link className="text-primary underline underline-offset-3" to="../rubric">rubric</Link>, open the set on <Link className="text-primary underline underline-offset-3" to="../setup">Setup</Link>, <Link className="text-primary underline underline-offset-3" to="../upload">upload</Link> the past projects and close submissions. Then enter the human scores below.</p>
                </Panel>
              )}
              {data.runs.length > 1 && (
                <Field label="Run" className="w-full sm:w-80">
                  {(f) => <Select {...f} value={chosen ?? ""} onChange={(e) => setParams(e.target.value ? { run: e.target.value } : {})}>{data.runs.map((r, i) => <option key={r.number} value={i === 0 ? "" : r.number}>Run {r.number}, {formatDate(r.started_at)}{r.state === "STOPPED" ? ", stopped" : r.state === "RUNNING" ? ", going on" : ""}</option>)}</Select>}
                </Field>
              )}
              {data.run?.state === "STOPPED" && <Notice>Run {data.run.number} was stopped after {data.run.done} results, so it has no numbers.</Notice>}
              {data.run && data.report && <RunReport run={data.run} report={data.report} />}
              <HumanScores data={data} locked={Boolean(running)} />
            </div>
            <Dialog open={asking === "start"} onOpenChange={(open) => !open && close()} title="Start a calibration run?" description={`Both judges mark ${plural(data.plan.projects, "project")} ${data.repeats} times. The numbers below are for all ${data.repeats} repeats together. Real use is normally lower.`}
              footer={<><Button disabled={start.isPending} onClick={close}>Cancel</Button><Button variant="primary" loading={start.isPending} disabled={money(budget) === undefined} onClick={() => start.mutate(data.plan.projects)}>Start</Button></>}>
              <div className={cn("grid gap-4")}>
                {start.error && <Notice tone="danger" role="alert">{start.error.message}</Notice>}
                <PlanTable plan={data.plan} twoRounds={data.plan.cost_two_rounds > data.plan.cost} />
                {data.spent_usd > 0 && <p className="text-muted">Earlier runs of this set used {formatUsd(data.spent_usd)}. The budget is for all runs of the set together.</p>}
                <BudgetField value={budget} onChange={setBudget} />
              </div>
            </Dialog>
            <ConfirmDialog open={asking === "stop"} onClose={close} title="Stop this run?" confirm="Stop this run" danger busy={stop.isPending} error={stop.error} onConfirm={() => stop.mutate()}>
              It will have no numbers. The run stays in the list as stopped, and you can start a new one.
            </ConfirmDialog>
          </>
        );
      }}
    </Loaded>
  );
}
