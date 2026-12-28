import { useEffect, useRef, useState } from "react";
import { JudgeName } from "@/components/ui/badge";
import { Loaded } from "@/components/ui/loaded";
import { Panel } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import { toRounds } from "@/features/evaluation/convert";
import { type ProjectDetail, type Result, useHackathonData } from "@/features/hackathon/data";
import { flagText } from "@/features/projects/labels";
import { PackedCode } from "@/features/review/packed-code";
import type { OpenCode } from "@/features/review/judge-column";
import { JudgeResults } from "@/features/review/judge-results";
import { type CodeTarget, REASON_TEXT } from "@/features/review/types";
import { formatDate } from "@/lib/format";
import { formatMark } from "@/lib/marks";
import { usePage } from "@/routes";

const how = (rounds: Result["rounds"]) => {
  const last = rounds.at(-1)!;
  if (rounds.length === 1) return `The judges were ${formatMark(last.gap!)} marks apart, so the higher score counts.`;
  return `The judges were too far apart in round 1, so both marked the project again. In round 2 they were ${formatMark(last.gap!)} marks apart, so the higher score of round 2 counts.`;
};

export function ResultPanel({ project }: { project: ProjectDetail }) {
  const { hackathon } = usePage();
  const path = `/submissions/${project.id}`;
  const result = useHackathonData<Result>(hackathon.id, `${path}/evaluation`, { refetchInterval: 5000 });
  const [code, setCode] = useState<CodeTarget | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const open: OpenCode = (target, element) => { opener.current = element; setCode(target); };
  useEffect(() => {
    if (code || !opener.current) return;
    opener.current.focus();
    opener.current.scrollIntoView?.({ block: "center" });
    opener.current = null;
  }, [code]);
  return (
    <Loaded query={result} label="Loading the evaluation">
      {(data) => {
        const last = data.rounds.at(-1);
        const noJudge = !last && project.score != null;
        if (!last && !noJudge && !data.superseded.length) return null;
        return (
          <>
            <Panel title="Evaluation" description={data.rubric_version ? `Marked with rubric version ${data.rubric_version}` : undefined}>
              <div className="grid gap-4">
                {data.test_mode && <Notice tone="warning">Test mode. These scores do not come from real judges and cannot be published.</Notice>}
                {last?.outcome === "FINAL" && (
                  <div>
                    <p><span className="nums text-3xl font-semibold">{formatMark(last.final_score!)}</span> <span className="text-muted">/ 100</span></p>
                    <p className="mt-1 text-muted">{how(data.rounds)}</p>
                  </div>
                )}
                {last?.outcome === "ROUND_2" && <p>The judges were {formatMark(last.gap!)} marks apart. Both now mark the project again, without knowing why.</p>}
                {last?.outcome === "REVIEW" && (
                  <div>
                    {project.score == null ? <p className="font-medium">No score yet. A person has to decide, because:</p> : <p><span className="nums text-3xl font-semibold">{formatMark(project.score)}</span> <span className="text-muted">/ 100, decided by a person, because:</span></p>}
                    <ul className="mt-1 list-disc pl-5">{last.reasons.map((r) => <li key={r}>{REASON_TEXT[r]}</li>)}</ul>
                  </div>
                )}
                {noJudge && (
                  <div>
                    <p><span className="nums text-3xl font-semibold">{formatMark(project.score!)}</span> <span className="text-muted">/ 100, decided by a person. No judge marked this project, because:</span></p>
                    <ul className="mt-1 list-disc pl-5">{project.flags.map((f) => <li key={f}>{flagText(f)}</li>)}</ul>
                  </div>
                )}
                {last && (
                  <dl className="grid gap-3 text-[13px] md:grid-cols-2">
                    {(["A", "B"] as const).map((j) => {
                      const run = last.judges[j];
                      return (
                        <div key={j}>
                          <dt><JudgeName judge={j} /></dt>
                          <dd className="mt-1 text-muted">
                            <span className="break-all">{run.model}</span>
                            {run.evidence_total > 0 && <>. {run.evidence_valid} of {run.evidence_total} quotes confirmed in the code</>}
                            {run.overall_feedback && <p className="mt-1 break-words text-text">{run.overall_feedback}</p>}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                )}
                {data.superseded.length > 0 && (
                  <details className="rounded-md border">
                    <summary className="cursor-pointer px-3 py-2 font-medium">Earlier results that no longer count</summary>
                    <ul className="divide-y border-t text-[13px]">
                      {data.superseded.map((o, i) => (
                        <li key={i} className="nums px-3 py-1.5">Rubric version {o.rubric_version}, round {o.round}: judge A {o.total_a === null ? "no answer" : formatMark(o.total_a)}, judge B {o.total_b === null ? "no answer" : formatMark(o.total_b)}. <span className="text-muted">Replaced {formatDate(o.superseded_at)}</span></li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </Panel>
            {last && (
              <>
                {code && <PackedCode path={`/hackathons/${hackathon.id}${path}/packed`} target={code} onClose={() => setCode(null)} />}
                <div className={code ? "hidden" : "grid gap-4"}>
                  <JudgeResults rounds={toRounds(data)} onOpen={project.files_deleted_at ? undefined : open} criteria={data.criteria.map((c) => ({ id: c.id, name: c.name, description: c.description, max: c.max_marks }))} />
                </div>
              </>
            )}
          </>
        );
      }}
    </Loaded>
  );
}
