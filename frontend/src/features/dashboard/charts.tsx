import type { ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import { useNavigate } from "react-router";
import { JudgeMark } from "@/components/ui/badge";
import { ChartFrame } from "@/features/dashboard/chart-frame";
import type { DashboardData, ScoredProject } from "@/features/dashboard/types";
import { type Filters, LEADERBOARD, gapBins, scoreBins } from "@/features/results/filters";
import { formatMark } from "@/lib/marks";

const axis = { stroke: "var(--grid)", tick: { fill: "var(--muted)", fontSize: 12 }, tickLine: false };
const margin = { top: 8, right: 12, bottom: 20, left: -8 };
const axisLabel = (value: string) => ({ value, position: "insideBottom" as const, offset: -14, fill: "var(--muted)", fontSize: 12 });
const plural = (n: number) => `${n} project${n === 1 ? "" : "s"}`;

const Tip = ({ children }: { children: ReactNode }) => (
  <div className="nums rounded-md border bg-surface px-3 py-2 text-[13px] shadow-pop">{children}</div>
);

interface Bin { label: string; range: string; count: number; filters: Filters }
/** Turns filters into the address of the results page. */
export type ResultsHref = (filters: Filters) => string;

/** Whole, round steps: 1, 2, 5, 10, 20, 50 ... */
function countTicks(max: number): number[] {
  const rough = Math.max(1, max / 4);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough)!;
  return Array.from({ length: Math.ceil(Math.max(1, max) / step) + 1 }, (_, i) => i * step);
}

function Histogram({ bins, unit, limitAfter, href }: { bins: Bin[]; unit: string; limitAfter?: string; href: ResultsHref }) {
  const navigate = useNavigate();
  const ticks = countTicks(Math.max(...bins.map((b) => b.count)));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={bins} margin={{ ...margin, top: limitAfter ? 22 : 8 }} barCategoryGap={2} accessibilityLayer={false}>
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis dataKey="label" {...axis} label={axisLabel(unit)} />
        <YAxis ticks={ticks} domain={[0, ticks.at(-1)!]} {...axis} axisLine={false} width={44} />
        <Tooltip
          cursor={{ fill: "var(--subtle)" }}
          isAnimationActive={false}
          content={({ active, payload }) => {
            const bin = payload?.[0]?.payload as Bin | undefined;
            return active && bin ? <Tip><strong className="font-semibold">{plural(bin.count)}</strong><br />{bin.range}</Tip> : null;
          }}
        />
        <Bar dataKey="count" fill="var(--primary)" className="cursor-pointer" onClick={(bar) => { const bin = bar.payload as Bin | undefined; if (bin) void navigate(href(bin.filters)); }} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        {limitAfter && (
          <ReferenceLine x={limitAfter} position="end" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="6 4"
            label={{ value: "Limit 5.0", position: "top", fill: "var(--muted)", fontSize: 12 }} />
        )}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function ScoreDistribution({ scores, provisional, href }: { scores: number[]; provisional: boolean; href: ResultsHref }) {
  const bins = scoreBins(scores);
  return (
    <ChartFrame title="Final scores" description={`${plural(scores.length)} with a final score${provisional && scores.length ? ". Provisional until published" : ""}`} columns={["Score", "Projects"]}
      rows={bins.map((b) => [b.range, b.count])} hrefs={bins.map((b) => (b.count ? href(b.filters) : undefined))}
      open={{ href: href(LEADERBOARD), label: `Open the leaderboard with ${plural(scores.length)}` }} empty={scores.length ? undefined : "No project has a final score yet."}>
      <Histogram bins={bins} unit="Final score, in groups of 5" href={href} />
    </ChartFrame>
  );
}

export function GapDistribution({ projects, href }: { projects: ScoredProject[]; href: ResultsHref }) {
  const bins = gapBins(projects.map((p) => p.gap));
  const over = projects.filter((p) => p.gap > 5).length;
  return (
    <ChartFrame title="Gap between judges" description={`Latest round. ${plural(over)} above the 5.0 limit`} columns={["Gap", "Projects"]}
      rows={bins.map((b) => [b.range, b.count])} hrefs={bins.map((b) => (b.count ? href(b.filters) : undefined))}
      open={{ href: href({ has: "judges", sort: "gap", descending: "true" }), label: `Open ${plural(projects.length)} by gap` }} empty={projects.length ? undefined : "No project was marked by both judges yet."}>
      <Histogram bins={bins} unit="Gap in marks, up to" limitAfter="5" href={href} />
    </ChartFrame>
  );
}

const Dot = ({ cx = 0, cy = 0 }: { cx?: number; cy?: number }) => (
  <circle cx={cx} cy={cy} r={4.5} fill="var(--primary)" fillOpacity={0.75} stroke="var(--surface)" strokeWidth={1} />
);
const Triangle = ({ cx = 0, cy = 0 }: { cx?: number; cy?: number }) => (
  <path d={`M${cx} ${cy - 6}l5.5 10h-11z`} fill="var(--warning)" stroke="var(--surface)" strokeWidth={1} />
);

export function JudgeAgreement({ projects, href }: { projects: ScoredProject[]; href: ResultsHref }) {
  const low = Math.min(90, Math.floor(Math.min(...projects.flatMap((p) => [p.judge_a, p.judge_b])) / 10) * 10);
  const ticks = Array.from({ length: (100 - low) / 10 + 1 }, (_, i) => low + i * 10);
  const within = projects.filter((p) => p.gap <= 5);
  const over = projects.filter((p) => p.gap > 5);
  return (
    <ChartFrame
      title="Judge A against Judge B"
      description="Each mark is one project. On the line, both judges agree"
      columns={["Team", "Judge A", "Judge B", "Gap"]}
      rows={projects.map((p) => [p.team_name, formatMark(p.judge_a), formatMark(p.judge_b), formatMark(p.gap)])}
      open={{ href: href({ has: "judges" }), label: `Open ${plural(projects.length)} with marks from both judges` }}
      empty={projects.length ? undefined : "No project was marked by both judges yet."}
      legend={
        <div className="flex flex-wrap gap-x-5 text-[13px] text-muted">
          <span className="flex items-center gap-1.5"><svg className="size-3" viewBox="0 0 12 12" aria-hidden><Dot cx={6} cy={6} /></svg>Gap up to 5.0</span>
          <span className="flex items-center gap-1.5"><svg className="size-3" viewBox="0 0 12 12" aria-hidden><Triangle cx={6} cy={7} /></svg>Gap above 5.0</span>
        </div>
      }
    >
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ ...margin, left: 4 }} accessibilityLayer={false}>
          <CartesianGrid stroke="var(--grid)" />
          <XAxis type="number" dataKey="judge_a" domain={[low, 100]} ticks={ticks} {...axis} label={axisLabel("Judge A total")} />
          <YAxis type="number" dataKey="judge_b" domain={[low, 100]} ticks={ticks} {...axis} axisLine={false} width={52}
            label={{ value: "Judge B total", angle: -90, position: "insideLeft", offset: 4, fill: "var(--muted)", fontSize: 12, style: { textAnchor: "middle" } }} />
          <ReferenceLine segment={[{ x: low, y: low }, { x: 100, y: 100 }]} stroke="var(--control)" strokeWidth={1.5} />
          <Tooltip
            cursor={false}
            isAnimationActive={false}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as ScoredProject | undefined;
              return active && p ? <Tip><strong className="font-semibold">{p.team_name}</strong><br />Judge A {formatMark(p.judge_a)}, Judge B {formatMark(p.judge_b)}<br />Gap {formatMark(p.gap)}</Tip> : null;
            }}
          />
          <Scatter data={within} shape={<Dot />} isAnimationActive={false} />
          <Scatter data={over} shape={<Triangle />} isAnimationActive={false} />
        </ScatterChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function CriterionAverages({ criteria, count, href }: { criteria: NonNullable<DashboardData["criteria"]>; count: number; href: ResultsHref }) {
  return (
    <ChartFrame
      title="Average mark by criterion"
      description={`From ${plural(count)}. Bars show the share of the maximum`}
      open={{ href: href({ has: "judges" }), label: `Open ${plural(count)} behind these averages` }}
      empty={criteria.length ? undefined : "No project was marked by both judges yet."}
      columns={["Criterion", "Maximum", "Judge A", "Judge B"]}
      rows={criteria.map((c) => [c.name, c.max_marks, formatMark(c.a), formatMark(c.b)])}
      legend={
        <div className="flex gap-5 text-[13px] text-muted">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-5 rounded-sm bg-judge-a" />Judge A</span>
          <span className="flex items-center gap-1.5"><span className="fill-judge-b-stripes h-2.5 w-5 rounded-sm" />Judge B</span>
        </div>
      }
    >
      <ul className="flex h-full flex-col justify-between gap-1 overflow-y-auto" tabIndex={0} aria-label="Average mark by criterion">
        {criteria.map((c) => (
          <li key={c.name} className="grid grid-cols-[7.5rem_1fr] items-center gap-3 sm:grid-cols-[10rem_1fr]">
            <span className="text-[13px] leading-tight">{c.name} <span className="text-muted">/ {c.max_marks}</span></span>
            <span className="grid gap-0.5">
              {(["a", "b"] as const).map((key) => (
                <span key={key} className="flex items-center gap-2">
                  <span className={`h-2.5 rounded-r-sm ${key === "a" ? "bg-judge-a" : "fill-judge-b-stripes"}`} style={{ width: `calc(${(c[key] / c.max_marks) * 100}% - 3.5rem * ${c[key] / c.max_marks})` }} />
                  <span className="nums text-xs leading-none text-muted"><span className="sr-only">Judge {key.toUpperCase()} </span>{formatMark(c[key])}</span>
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </ChartFrame>
  );
}

export const JudgeLabel = ({ judge, model }: { judge: "A" | "B"; model: string }) => (
  <span className="flex min-w-0 items-center gap-2"><JudgeMark judge={judge} /><span className="min-w-0"><span className="font-medium">Judge {judge}</span><span className="block truncate text-xs text-muted">{model}</span></span></span>
);
