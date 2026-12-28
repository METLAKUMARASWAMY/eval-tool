import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Badge, type Status, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader, Panel } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import { CriterionAverages, GapDistribution, JudgeAgreement, JudgeLabel, type ResultsHref, ScoreDistribution } from "@/features/dashboard/charts";
import type { DashboardData, QueueTask, Spending } from "@/features/dashboard/types";
import { JOB_LABEL } from "@/features/projects/labels";
import { cn } from "@/lib/cn";
import { formatDate, formatUsd, plural } from "@/lib/format";

interface Props {
  hackathon: string;
  data: DashboardData;
  resultsHref: ResultsHref;
  /** Not for Viewers. */
  reviewHref?: string;
  /** Only for Admins. */
  queueHref?: string;
  /** Only for Admins. */
  next?: ReactNode;
}

const countOf = (data: DashboardData, status: Status) => data.statuses.find((s) => s.status === status)?.count ?? 0;

function Attention({ data, resultsHref }: Pick<Props, "data" | "resultsHref">) {
  const items = [
    { status: "NEEDS_REVIEW", label: "Needs review", help: "The judges could not settle these", tone: "text-warning" },
    { status: "ON_HOLD", label: "On hold", help: "Possible copies. Not sent to the judges", tone: "text-warning" },
    { status: "FAILED", label: "Failed", help: "Processing stopped with an error", tone: "text-danger" },
  ] as const;
  return (
    <section aria-label="Needs attention" className="rounded-md border bg-surface shadow-sm">
      <ul className="grid divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {items.map((item) => {
          const count = countOf(data, item.status);
          return (
            <li key={item.status}>
              <Link to={resultsHref({ status: item.status })} className="flex h-full items-center gap-4 px-5 py-4 hover:bg-subtle">
                <span className={cn("min-w-8 text-3xl font-semibold tracking-tight", count ? item.tone : "text-muted")}>{count}</span>
                <span className="min-w-0 flex-1"><span className="block font-medium">{item.label}</span><span className="block text-[13px] text-muted">{item.help}</span></span>
                <ArrowRight className="size-4 shrink-0 text-muted" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const DONE: Status[] = ["AUTO_FINALISED", "MANUALLY_FINALISED", "DISQUALIFIED", "NOT_RANKED", "PUBLISHED"];

function Progress({ data, resultsHref }: Pick<Props, "data" | "resultsHref">) {
  const finished = DONE.reduce((sum, status) => sum + countOf(data, status), 0);
  const percent = data.total ? Math.round((finished / data.total) * 100) : 0;
  return (
    <Panel title="Progress" description={`${finished} of ${plural(data.total, "project")} have an outcome`}>
      <div role="progressbar" aria-label="Projects with an outcome" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-primary-soft">
        <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
      {data.total === 0 ? <p className="mt-3 text-muted">No projects were uploaded yet.</p> : (
        <ul className="mt-3 -mb-2 divide-y">
          {data.statuses.map((p) => (
            <li key={p.status}>
              <Link to={resultsHref({ status: p.status })} className="-mx-2 flex min-h-9 items-center justify-between rounded-sm px-2 hover:bg-subtle">
                <StatusBadge status={p.status} /><span className="nums font-medium">{p.count}</span>
              </Link>
            </li>
          ))}
          <li><Link to={resultsHref({})} className="-mx-2 flex min-h-9 items-center justify-between rounded-sm px-2 font-medium hover:bg-subtle">All projects<span className="nums">{data.total}</span></Link></li>
        </ul>
      )}
    </Panel>
  );
}

const STAGES = [["PACK", "Pack"], ["CHECK", "Compare"], ["EVALUATE", "Evaluate"], ["VERIFY", "Verify"]] as const;
const taskName = (task: QueueTask) => task.team_name ?? JOB_LABEL[task.kind];

function Queue({ queue, href }: { queue: NonNullable<DashboardData["queue"]>; href?: string }) {
  const active = queue.current ? STAGES.findIndex(([kind]) => kind === queue.current!.kind) : -1;
  const summary = queue.paused ? `Stopped. ${queue.waiting} waiting`
    : queue.current || queue.waiting ? `${queue.waiting} waiting. ${queue.finishes_at ? `The judges finish at about ${formatDate(queue.finishes_at)}` : "The finish time is not known yet"}` : "Nothing is being processed";
  return (
    <Panel title="Live queue" description={summary}>
      {queue.current && (
        <div className="rounded-md bg-subtle p-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="min-w-0 truncate font-medium">{taskName(queue.current)}</p>
            {queue.current.round && <p className="nums shrink-0 text-[13px] text-muted">Round {queue.current.round}</p>}
          </div>
          <ol className="mt-3 grid grid-cols-4 gap-1.5" aria-label="Stages">
            {STAGES.map(([kind, stage], i) => (
              <li key={kind} aria-current={i === active ? "step" : undefined} className={cn("text-xs", i === active ? "font-semibold text-primary" : "text-muted")}>
                <span className={cn("mb-1 block h-1 rounded-full", i < active ? "bg-primary" : i === active ? "animate-pulse bg-primary" : "bg-control/40")} />
                {stage}<span className="sr-only">{i < active ? " done" : i === active ? " in progress" : " waiting"}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {queue.next.length > 0 && (
        <ol className="mt-2 divide-y">
          {queue.next.map((job, i) => (
            <li key={i} className="flex min-h-9 items-center gap-3">
              <span className="nums w-4 text-right text-[13px] text-muted">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{taskName(job)}</span>
              {job.team_name && <span className="shrink-0 text-[13px] text-muted">{JOB_LABEL[job.kind]}</span>}
            </li>
          ))}
        </ol>
      )}
      {href && <p className="mt-3"><Link className="text-primary underline underline-offset-3" to={href}>Open the queue</Link></p>}
    </Panel>
  );
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** The bar changes its colour and its words at 80%. */
export function BudgetMeter({ usage }: { usage: Pick<Spending, "spent_usd" | "max_budget_usd" | "warning" | "paused"> }) {
  if (usage.max_budget_usd === null) return <p><span className="text-2xl font-semibold tracking-tight">{formatUsd(usage.spent_usd)}</span> <span className="text-muted">used, no budget set</span></p>;
  const percent = Math.round((usage.spent_usd / usage.max_budget_usd) * 100);
  const stopped = usage.paused === "BUDGET";
  return (
    <>
      <p><span className="text-2xl font-semibold tracking-tight">{formatUsd(usage.spent_usd)}</span> <span className="text-muted">of {formatUsd(usage.max_budget_usd)} budget ({percent}%)</span></p>
      <div role="meter" aria-label="Budget used" aria-valuenow={Math.min(100, percent)} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-2 overflow-hidden rounded-full bg-primary-soft">
        <div className={cn("h-full rounded-full", stopped ? "bg-danger" : usage.warning ? "bg-warning" : "bg-primary")} style={{ width: `${Math.min(100, percent)}%` }} />
      </div>
      {stopped ? <Notice tone="danger" className="mt-3">Stopped, because the next project could go over the budget.</Notice>
        : usage.warning && <Notice tone="warning" className="mt-3">80% or more of the budget is used. The evaluation stops before it goes over.</Notice>}
    </>
  );
}

function Usage({ usage }: { usage: Spending }) {
  const test = usage.judges.some((j) => j.mode === "fake");
  return (
    <Panel className="md:col-span-2 xl:col-span-1" title="Model usage and cost" description={test ? "Test mode. This is what real judges would have cost. Nothing was paid" : "Estimated from the tokens each provider reports"}>
      <BudgetMeter usage={usage} />
      {usage.judges.length > 0 && (
        <table className="nums mt-4 w-full">
          <thead className="text-[13px] text-muted"><tr className="border-b">
            <th scope="col" className="pb-1.5 text-left font-medium">Judge</th>
            {["Calls", "Tokens", "Cost"].map((h) => <th key={h} scope="col" className="pb-1.5 pl-3 text-right font-medium">{h}</th>)}
          </tr></thead>
          <tbody>
            {usage.judges.map((j) => (
              <tr key={j.judge + j.model + j.mode} className="border-b last:border-0">
                <td className="max-w-0 min-w-28 py-2" width="55%"><JudgeLabel judge={j.judge} model={j.model} /></td>
                <td className="pl-3 text-right">{j.calls}</td><td className="pl-3 text-right">{compact.format(j.input_tokens + j.output_tokens)}</td><td className="pl-3 text-right">{formatUsd(j.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

export function DashboardView({ hackathon, data, resultsHref, reviewHref, queueHref, next }: Props) {
  const { points, criteria, queue, usage } = data;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <PageHeader
        title="Dashboard"
        description={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span>{hackathon}. {plural(data.total, "project")}{data.rubric_version && `, rubric version ${data.rubric_version}`}</span>{data.provisional ? <Badge tone="warning">Scores are provisional</Badge> : <Badge tone="success">Published</Badge>}</span>}
        action={reviewHref && <Button asChild variant="primary"><Link to={reviewHref}>Review next project<ArrowRight aria-hidden /></Link></Button>}
      />
      {next}
      {data.test_mode && <Notice tone="warning">Test mode. The marks come from a fake server, not from real judges, and can never be published.</Notice>}
      {points && <Attention data={data} resultsHref={resultsHref} />}
      <div className={cn("grid gap-5", queue && "md:grid-cols-2", usage && "xl:grid-cols-3")}>
        <Progress data={data} resultsHref={resultsHref} />
        {queue && <Queue queue={queue} href={queueHref} />}
        {usage && <Usage usage={usage} />}
      </div>
      {points || !data.provisional ? (
        <div className="grid gap-5 xl:grid-cols-2">
          <ScoreDistribution scores={data.scores} provisional={data.provisional} href={resultsHref} />
          {points && <GapDistribution projects={points} href={resultsHref} />}
          {points && <JudgeAgreement projects={points} href={resultsHref} />}
          {points && criteria && <CriterionAverages criteria={criteria} count={points.length} href={resultsHref} />}
        </div>
      ) : <Notice>Scores and the leaderboard appear here after the results are published.</Notice>}
    </div>
  );
}
