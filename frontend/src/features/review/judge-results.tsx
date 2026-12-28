import { useState } from "react";
import { Badge, type Judge, JudgeMark, JudgeName } from "@/components/ui/badge";
import { Segmented } from "@/components/ui/segmented";
import { JudgeColumn, type OpenCode } from "@/features/review/judge-column";
import type { Criterion, ShownRound } from "@/features/review/types";
import { cn } from "@/lib/cn";
import { formatMark, gapBetween } from "@/lib/marks";

const JUDGES: Judge[] = ["A", "B"];
const gapOf = (a?: number | null, b?: number | null) => (a == null || b == null ? null : gapBetween(a, b));
const mark = (value?: number | null) => (value == null ? "–" : formatMark(value));

/** Both judges next to each other, for each round and criterion. */
export function JudgeResults({ criteria, rounds, onOpen }: { criteria: Criterion[]; rounds: ShownRound[]; onOpen?: OpenCode }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [tab, setTab] = useState<Judge>("A");
  const round = rounds.find((r) => String(r.round) === chosen) ?? rounds.at(-1)!;
  const { A, B } = round.judges;
  const gaps = criteria.map(({ id }) => gapOf(A.criteria[id]?.score, B.criteria[id]?.score));
  const widest = Math.max(...gaps.map((g) => g ?? 0));
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-md border bg-surface px-5 py-3 shadow-sm">
        <dl className="nums flex flex-wrap items-center gap-x-6 gap-y-2">
          {JUDGES.map((j) => (
            <div key={j} className="flex items-center gap-2"><dt><JudgeName judge={j} /></dt><dd className="text-xl font-semibold">{round.judges[j].total === null ? <span className="text-base text-warning">No usable answer</span> : mark(round.judges[j].total)}</dd></div>
          ))}
          <div className="flex items-center gap-2"><dt className="text-muted">Gap</dt><dd className="text-xl font-semibold">{mark(gapOf(A.total, B.total))}</dd></div>
        </dl>
        {rounds.length > 1 && (
          <Segmented legend="Round" hideLegend value={String(round.round)} onChange={setChosen} options={rounds.map((r) => ({ value: String(r.round), label: `Round ${r.round}` }))} />
        )}
      </div>
      <Segmented<Judge> className="md:hidden" legend="Judge" hideLegend value={tab} onChange={setTab}
        options={JUDGES.map((j) => ({ value: j, label: <><JudgeMark judge={j} />Judge {j}</> }))} />

      {criteria.map((criterion, index) => {
        const gap = gaps[index] ?? null;
        const biggest = gap !== null && gap === widest && gap > 0;
        return (
          <section key={criterion.id} aria-labelledby={`c-${criterion.id}`} className={cn("rounded-md border bg-surface shadow-sm", biggest && "border-warning")}>
            <header className="border-b px-5 py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 id={`c-${criterion.id}`} className="text-base font-semibold">{criterion.name}</h2>
                <span className="nums text-muted">out of {criterion.max}</span>
                <span className="ml-auto">{biggest ? <Badge tone="warning">Biggest difference: {formatMark(gap)}</Badge> : gap !== null && <span className="nums text-[13px] text-muted">Difference {formatMark(gap)}</span>}</span>
              </div>
              <p className="text-[13px] text-muted">{criterion.description}</p>
            </header>
            <div className="grid md:grid-cols-2 md:divide-x">
              {JUDGES.map((j) => {
                const result = round.judges[j].criteria[criterion.id];
                return (
                  <div key={j} className={cn("min-w-0 px-5 py-4 md:block", tab !== j && "hidden")}>
                    <div className="mb-3 flex items-center justify-between">
                      <JudgeName judge={j} />
                      {result && <span className="nums"><span className="text-lg font-semibold">{formatMark(result.score)}</span> <span className="text-muted">/ {criterion.max}</span></span>}
                    </div>
                    {result ? <JudgeColumn judge={j} result={result} onOpen={onOpen} /> : <p className="text-muted">{round.judges[j].problem ?? "This judge gave no usable answer."}</p>}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </>
  );
}
