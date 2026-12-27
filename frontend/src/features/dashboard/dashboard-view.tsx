import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { type Status, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader, Panel } from "@/components/ui/section";
import { CriterionAverages, GapDistribution, JudgeAgreement, JudgeLabel, ScoreDistribution } from "@/features/dashboard/charts";
import type { DashboardData } from "@/features/dashboard/types";
import { cn } from "@/lib/cn";

interface Props {
  hackathon: string;
  data: DashboardData;
  resultsHref: (status?: Status) => string;
  reviewHref?: string;
}

function Attention({ data, resultsHref }: Pick<Props, "data" | "resultsHref">) {
  const count = (status: Status) => data.projects.find((p) => p.status === status)?.count ?? 0;
  const items: { status: Status; count: number; label: string; help: string; tone: string }[] = [
    { status: "NEEDS_REVIEW", count: count("NEEDS_REVIEW"), label: "Needs review", help: "The judges could not settle these", tone: "text-warning" },
    ...(data.onHold === null ? [] : [{ status: "ON_HOLD" as const, count: data.onHold, label: "On hold", help: "Possible copies. Not sent to the judges", tone: "text-warning" }]),
    { status: "FAILED", count: count("FAILED"), label: "Failed", help: "Processing stopped with an error", tone: "text-danger" },
  ];
  return (
    <section aria-label="Needs attention" className="rounded-md border bg-surface shadow-sm">
      <ul className={cn("grid divide-y sm:divide-x sm:divide-y-0", items.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
        {items.map((item) => (
          <li key={item.status}>
            <Link to={resultsHref(item.status)} className="group flex h-full items-center gap-4 px-5 py-4 hover:bg-subtle">
              <span className={cn("min-w-8 text-3xl font-semibold tracking-tight", item.count ? item.tone : "text-muted")}>{item.count}</span>
              <span className="min-w-0 flex-1"><span className="block font-medium">{item.label}</span><span className="block text-[13px] text-muted">{item.help}</span></span>
              <ArrowRight className="size-4 shrink-0 text-muted" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Progress({ data, resultsHref }: Pick<Props, "data" | "resultsHref">) {
  const finished = data.projects.filter((p) => ["AUTO_FINALISED", "MANUALLY_FINALISED", "DISQUALIFIED", "PUBLISHED"].includes(p.status)).reduce((n, p) => n + p.count, 0);
  const percent = data.total ? Math.round((finished / data.total) * 100) : 0;
  return (
    <Panel title="Progress" description={`${finished} of ${data.total} projects have an outcome`}>
      <div role="progressbar" aria-label="Projects with an outcome" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-primary-soft">
        <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
      <ul className="mt-3 -mb-2 divide-y">
        {data.projects.filter((p) => p.count).map((p) => (
          <li key={p.status}>
            <Link to={resultsHref(p.status)} className="-mx-2 flex min-h-9 items-center justify-between rounded-sm px-2 hover:bg-subtle">
              <StatusBadge status={p.status} /><span className="nums font-medium">{p.count}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const STAGES = ["Pack", "Evaluate", "Verify", "Decide"];

function Queue({ queue }: { queue: DashboardData["queue"] }) {
  const active = queue.current ? STAGES.indexOf(queue.current.stage) : -1;
  return (
    <Panel title="Live queue" description={queue.current ? `${queue.waiting} waiting. Expected to finish at ${queue.finishesAt}` : "Nothing is being processed"}>
      {queue.current && (
        <div className="rounded-md bg-subtle p-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="min-w-0 truncate font-medium">{queue.current.team}</p>
            <p className="nums shrink-0 text-[13px] text-muted">Round {queue.current.round}, {queue.current.elapsed}</p>
          </div>
          <ol className="mt-3 grid grid-cols-4 gap-1.5" aria-label="Stages">
            {STAGES.map((stage, i) => (
              <li key={stage} aria-current={i === active ? "step" : undefined} className={cn("text-xs", i === active ? "font-semibold text-primary" : "text-muted")}>
                <span className={cn("mb-1 block h-1 rounded-full", i < active ? "bg-primary" : i === active ? "animate-pulse bg-primary" : "bg-control/40")} />
                {stage}<span className="sr-only">{i < active ? " done" : i === active ? " in progress" : " waiting"}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      <ol className="mt-2 -mb-2 divide-y">
        {queue.next.map((job, i) => (
          <li key={job.team} className="flex min-h-9 items-center gap-3">
            <span className="nums w-4 text-right text-[13px] text-muted">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate">{job.team}</span>
            <span className="shrink-0 text-[13px] text-muted">{job.stage}</span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function Usage({ usage }: { usage: NonNullable<DashboardData["usage"]> }) {
  const percent = Math.min(100, Math.round((usage.spent / usage.budget) * 100));
  const state = percent >= 100 ? "bg-danger" : percent >= 80 ? "bg-warning" : "bg-primary";
  return (
    <Panel className="md:col-span-2 xl:col-span-1" title="Model usage and cost" description="Estimated from the tokens each provider reports">
      <p><span className="text-2xl font-semibold tracking-tight">{usd.format(usage.spent)}</span> <span className="text-muted">of {usd.format(usage.budget)} budget ({percent}%)</span></p>
      <div role="meter" aria-label="Budget used" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-2 overflow-hidden rounded-full bg-primary-soft">
        <div className={cn("h-full rounded-full", state)} style={{ width: `${percent}%` }} />
      </div>
      <table className="nums mt-4 w-full">
        <thead className="text-[13px] text-muted"><tr className="border-b">
          <th scope="col" className="pb-1.5 text-left font-medium">Judge</th>
          {["Calls", "Tokens", "Cost"].map((h) => <th key={h} scope="col" className="pb-1.5 pl-3 text-right font-medium">{h}</th>)}
        </tr></thead>
        <tbody>
          {usage.judges.map((j) => (
            <tr key={j.judge} className="border-b last:border-0">
              <td className="max-w-0 min-w-28 py-2" width="55%"><JudgeLabel judge={j.judge} model={j.model} /></td>
              <td className="pl-3 text-right">{j.calls}</td><td className="pl-3 text-right">{compact.format(j.tokens)}</td><td className="pl-3 text-right">{usd.format(j.cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

export function DashboardView({ hackathon, data, resultsHref, reviewHref }: Props) {
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Dashboard"
        description={`${hackathon}. ${data.total} submissions`}
        action={reviewHref && <Button asChild variant="primary"><Link to={reviewHref}>Review next project<ArrowRight aria-hidden /></Link></Button>}
      />
      <Attention data={data} resultsHref={resultsHref} />
      <div className={cn("grid gap-5 md:grid-cols-2", data.usage && "xl:grid-cols-3")}>
        <Progress data={data} resultsHref={resultsHref} />
        <Queue queue={data.queue} />
        {data.usage && <Usage usage={data.usage} />}
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <ScoreDistribution projects={data.scored} />
        <GapDistribution projects={data.scored} />
        <JudgeAgreement projects={data.scored} />
        <CriterionAverages criteria={data.criteria} />
      </div>
    </div>
  );
}
