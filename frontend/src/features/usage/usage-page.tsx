import { useQuery } from "@tanstack/react-query";
import { ChartColumn } from "lucide-react";
import { Link } from "react-router";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader, Panel } from "@/components/ui/section";
import { EmptyState, Notice } from "@/components/ui/states";
import { ChartFrame } from "@/features/dashboard/chart-frame";
import { JudgeLabel } from "@/features/dashboard/charts";
import type { JudgeUsage } from "@/features/dashboard/types";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatUsd, plural } from "@/lib/format";

interface HackathonUsage { id: string; name: string; is_calibration: boolean; calls: number; failed: number; input_tokens: number; output_tokens: number; cost: number; max_budget_usd: number | null; warning: boolean; paused: string | null }
interface DayUsage { day: string; judge: "A" | "B"; calls: number; input_tokens: number; output_tokens: number; cost: number }
export interface UsageData {
  mode: "fake" | "test" | "live"; judges_now: { judge: "A" | "B"; model: string }[]; calls: number; tokens: number; cost: number;
  judges: JudgeUsage[]; hackathons: HackathonUsage[]; days: DayUsage[]; limits: { judge: string; window: string; used: number; limit: number; warning: boolean }[];
}

const count = (n: number) => n.toLocaleString("en");
const MODE = { fake: "Fake server", test: "Test models", live: "Real judges" } as Record<string, string>;
const dayName = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function Days({ days }: { days: DayUsage[] }) {
  const names = [...new Set(days.map((d) => d.day))];
  const of = (day: string, judge: string) => days.find((d) => d.day === day && d.judge === judge)?.cost ?? 0;
  const data = names.map((day) => ({ label: dayName.format(new Date(day)), a: of(day, "A"), b: of(day, "B") }));
  const axis = { stroke: "var(--grid)", tick: { fill: "var(--muted)", fontSize: 12 }, tickLine: false };
  return (
    <ChartFrame title="Cost by day" description="The last 30 days with any use, in UTC" columns={["Day", "Judge A", "Judge B", "Both"]}
      rows={data.map((d) => [d.label, formatUsd(d.a), formatUsd(d.b), formatUsd(d.a + d.b)])}
      legend={<div className="flex gap-5 text-[13px] text-muted"><span className="flex items-center gap-1.5"><span className="h-2.5 w-5 rounded-sm bg-judge-a" />Judge A</span><span className="flex items-center gap-1.5"><span className="fill-judge-b-stripes h-2.5 w-5 rounded-sm" />Judge B</span></div>}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 4 }} accessibilityLayer={false}>
          <defs><pattern id="judge-b" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="var(--judge-b)" /><rect width="3" height="7" fill="var(--judge-b-stripe)" /></pattern></defs>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="label" {...axis} />
          <YAxis {...axis} axisLine={false} width={56} tickFormatter={(v: number) => formatUsd(v)} />
          <Tooltip cursor={{ fill: "var(--subtle)" }} isAnimationActive={false} content={({ active, payload }) => {
            const d = payload?.[0]?.payload as (typeof data)[number] | undefined;
            return active && d ? <div className="nums rounded-md border bg-surface px-3 py-2 text-[13px] shadow-pop"><strong className="font-semibold">{d.label}</strong><br />Judge A {formatUsd(d.a)}<br />Judge B {formatUsd(d.b)}</div> : null;
          }} />
          <Bar dataKey="a" stackId="cost" fill="var(--judge-a)" stroke="var(--surface)" maxBarSize={24} isAnimationActive={false} />
          <Bar dataKey="b" stackId="cost" fill="url(#judge-b)" stroke="var(--surface)" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

const TH = "px-3 py-2 font-medium first:pl-5 last:pr-5";
const TD = "px-3 py-2.5 first:pl-5 last:pr-5";

export default function UsagePage() {
  const usage = useQuery({ queryKey: ["usage"], queryFn: () => api<UsageData>("GET", "/usage"), refetchInterval: 10_000 });
  return (
    <>
      <PageHeader title="Usage" description="What the judges used in all hackathons, from every single request." />
      <div className="mt-5">
        <Loaded query={usage} label="Loading usage">
          {(data) => {
            const fake = data.judges.some((j) => j.mode === "fake");
            return (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
                {(fake || data.mode === "fake") && <Notice tone="warning">Test mode. A fake server plays the judges. The costs show what real judges would have cost for the same tokens. Nothing was paid.</Notice>}
                {data.limits.filter((l) => l.warning).map((l) => <Notice key={l.judge + l.window} tone="warning">Judge {l.judge} has used {count(l.used)} of {count(l.limit)} tokens for this {l.window}, which is 80% or more.</Notice>)}
                {data.calls === 0 ? <div className="rounded-md border bg-surface shadow-sm"><EmptyState icon={ChartColumn} title="Nothing used yet">Numbers appear here when an evaluation starts.</EmptyState></div> : (
                  <>
                    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border shadow-sm sm:grid-cols-4">
                      {([["Cost", formatUsd(data.cost)], ["Requests", count(data.calls)], ["Failed requests", count(data.judges.reduce((n, j) => n + j.failed, 0))], ["Tokens", count(data.tokens)]] as const).map(([name, value]) => <div key={name} className="bg-surface px-5 py-3"><dt className="text-muted">{name}</dt><dd className="nums text-xl font-semibold">{value}</dd></div>)}
                    </dl>
                    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                      {data.days.length > 0 && <Days days={data.days} />}
                      <Panel title="By judge" flush>
                        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Use by judge">
                          <table className="nums w-full text-right">
                            <thead className="border-y text-[13px] text-muted"><tr><th scope="col" className={cn(TH, "text-left")}>Judge</th>{["Requests", "Tokens in", "Tokens out", "Average time", "Cost"].map((h) => <th key={h} scope="col" className={TH}>{h}</th>)}</tr></thead>
                            <tbody className="divide-y">
                              {data.judges.map((j) => (
                                <tr key={j.judge + j.model + j.mode}>
                                  <td className={cn(TD, "min-w-56 text-left")}><JudgeLabel judge={j.judge} model={j.model} /><span className="mt-1 inline-block"><Badge tone={j.mode === "live" ? "success" : "warning"}>{MODE[j.mode] ?? j.mode}</Badge></span></td>
                                  <td className={TD}>{count(j.calls)}{j.failed > 0 && <span className="block text-[13px] text-danger">{j.failed} failed</span>}</td><td className={TD}>{count(j.input_tokens)}</td><td className={TD}>{count(j.output_tokens)}</td><td className={TD}>{(j.milliseconds / 1000).toFixed(1)} s</td><td className={cn(TD, "font-medium")}>{formatUsd(j.cost)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </Panel>
                    </div>
                    <Panel title="By hackathon" flush>
                      <ul className="divide-y border-t">
                        {data.hackathons.map((h) => (
                          <li key={h.id} className="grid gap-x-6 gap-y-1 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                            <div className="min-w-0">
                              <p className="flex flex-wrap items-center gap-2"><Link className="font-medium wrap-anywhere text-primary underline underline-offset-3" to={`/h/${h.id}`}>{h.name}</Link>{h.is_calibration && <Badge>Calibration</Badge>}{h.paused === "BUDGET" ? <Badge tone="danger">Stopped at the budget</Badge> : h.warning && <Badge tone="warning">80% of the budget used</Badge>}</p>
                              <p className="nums text-[13px] text-muted">{plural(h.calls, "request")}, {count(h.input_tokens + h.output_tokens)} tokens</p>
                            </div>
                            <p className="nums sm:text-right"><span className="font-medium">{formatUsd(h.cost)}</span> <span className="text-muted">{h.max_budget_usd === null ? "no budget" : `of ${formatUsd(h.max_budget_usd)}`}</span></p>
                          </li>
                        ))}
                      </ul>
                    </Panel>
                  </>
                )}
                <Panel title="Judges in the server settings">
                  <ul className="grid gap-3 sm:grid-cols-2">{data.judges_now.map((j) => <li key={j.judge}><JudgeLabel judge={j.judge} model={j.model} /></li>)}</ul>
                  <p className="mt-3 text-muted">Now: {MODE[data.mode]}. {data.limits.length ? data.limits.map((l) => `Judge ${l.judge}: ${count(l.used)} of ${count(l.limit)} tokens for this ${l.window}`).join(". ") : "No provider token limits are set."}</p>
                </Panel>
              </div>
            );
          }}
        </Loaded>
      </div>
    </>
  );
}
