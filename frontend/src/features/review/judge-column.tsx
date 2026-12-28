import { CircleMinus, CirclePlus, FileCode, SearchX, TriangleAlert } from "lucide-react";
import type { Judge } from "@/components/ui/badge";
import type { CodeTarget, CriterionResult, Evidence } from "@/features/review/types";
import { formatMark } from "@/lib/marks";

export type OpenCode = (target: CodeTarget, opener: HTMLElement) => void;

const fileLink = "inline-flex min-h-6 max-w-full items-center gap-1.5 text-left font-mono text-xs text-primary underline underline-offset-3 hover:text-primary-hover";

/** Without `onOpen` the code does not exist any more, so the file is only named. */
function EvidenceView({ evidence, onOpen }: { evidence: Evidence; onOpen?: OpenCode }) {
  const files = evidence.type === "found" ? [evidence.file] : evidence.lookedIn;
  return (
    <div className="mt-1.5">
      {!evidence.valid && (
        <p className="mb-1 flex items-start gap-1.5 text-[13px] font-medium text-warning">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />Not confirmed: this quote is not in the lines the judge named.
        </p>
      )}
      {evidence.type === "missing" && <p className="flex items-center gap-1.5 text-[13px] text-muted"><SearchX className="size-3.5" aria-hidden />Not found after checking:</p>}
      {evidence.type === "found" && <code className="block rounded-sm bg-subtle px-2 py-1 font-mono text-xs wrap-anywhere whitespace-pre-wrap">{evidence.quote}</code>}
      <div className="flex flex-wrap gap-x-4">
        {files.map((file) => {
          const range = evidence.type === "found" ? { from: evidence.from, to: evidence.to } : {};
          const name = <><FileCode className="size-3.5 shrink-0" aria-hidden /><span className="break-all">{file}{evidence.type === "found" && `:${evidence.from === evidence.to ? evidence.from : `${evidence.from}-${evidence.to}`}`}</span></>;
          return onOpen
            ? <button key={file} type="button" className={fileLink} onClick={(e) => onOpen({ file, ...range }, e.currentTarget)}>{name}</button>
            : <span key={file} className="inline-flex min-h-6 max-w-full items-center gap-1.5 font-mono text-xs text-muted">{name}</span>;
        })}
      </div>
    </div>
  );
}

export function JudgeColumn({ judge, result, onOpen }: { judge: Judge; result: CriterionResult; onOpen?: OpenCode }) {
  return (
    <div className="min-w-0">
      {result.deductions.length > 0 && (
        <ul aria-label={`Judge ${judge}: marks lost`} className="grid grid-cols-[minmax(0,1fr)] gap-4 wrap-anywhere">
          {result.deductions.map((d, index) => (
            <li key={index}>
              <p className="flex items-start gap-2">
                <CircleMinus className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
                <span className="min-w-0 flex-1 font-medium">{d.reason}</span>
                <span className="nums shrink-0 font-medium"><span aria-hidden>−</span><span className="sr-only">minus </span>{formatMark(d.marksLost)}</span>
              </p>
              <div className="pl-6">
                <p>{d.cause}</p>
                <EvidenceView evidence={d.evidence} onOpen={onOpen} />
                <p className="mt-1 text-[13px] text-muted"><span className="font-medium">To improve:</span> {d.howToImprove}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {result.strengths.length > 0 && (
        <ul aria-label={`Judge ${judge}: strengths`} className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 wrap-anywhere first:mt-0">
          {result.strengths.map((s, index) => (
            <li key={index}>
              <p className="flex items-start gap-2"><CirclePlus className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /><span className="min-w-0 font-medium">{s.reason}</span></p>
              <div className="pl-6"><EvidenceView evidence={s.evidence} onOpen={onOpen} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
