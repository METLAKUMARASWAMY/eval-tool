import { zodResolver } from "@hookform/resolvers/zod";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useBlocker } from "react-router";
import { Badge, type Judge, JudgeMark, JudgeName, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { PageHeader } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { Notice } from "@/components/ui/states";
import { CodeViewer } from "@/features/review/code-viewer";
import { JudgeColumn, type OpenCode } from "@/features/review/judge-column";
import { ReviewForm } from "@/features/review/review-form";
import { type ReviewValues, reviewSchema, reviewTotal, startingItems } from "@/features/review/rules";
import { type CodeTarget, REASON_TEXT, type ReviewData } from "@/features/review/types";
import { cn } from "@/lib/cn";
import { formatMark, gapBetween } from "@/lib/marks";

interface Props {
  data: ReviewData;
  /** Resolves when the review is saved. */
  onSubmit: (values: ReviewValues, total: number) => Promise<void>;
  submitNote?: ReactNode;
}

function UnsavedChanges({ dirty }: { dirty: boolean }) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  return (
    <Dialog
      open={blocker.state === "blocked"}
      onOpenChange={(open) => !open && blocker.reset?.()}
      title="Leave without submitting?"
      description="Your marks and reasons for this project are not saved. If you leave now, they will be lost."
      footer={<><Button onClick={() => blocker.reset?.()}>Stay on this page</Button><Button variant="danger" onClick={() => blocker.proceed?.()}>Leave and discard</Button></>}
    />
  );
}

export function ReviewView({ data, onSubmit, submitNote }: Props) {
  const latest = data.rounds.at(-1)!;
  const [roundNo, setRoundNo] = useState(String(latest.round));
  const [tab, setTab] = useState<Judge>("A");
  const [code, setCode] = useState<CodeTarget | null>(null);
  const [confirm, setConfirm] = useState<ReviewValues | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const opener = useRef<HTMLElement | null>(null);

  const form = useForm<ReviewValues>({
    resolver: zodResolver(reviewSchema(data.criteria, latest)),
    defaultValues: { start: "EMPTY", items: startingItems("EMPTY", data.criteria, latest), justification: "" },
    mode: "onTouched",
  });
  const items = useWatch({ control: form.control, name: "items" });
  const liveTotal = reviewTotal(items, data.criteria);

  const round = data.rounds.find((r) => String(r.round) === roundNo) ?? latest;
  const gaps = data.criteria.map(({ id }) => gapBetween(round.judges.A.criteria[id]!.score, round.judges.B.criteria[id]!.score));
  const widest = Math.max(...gaps);

  const openCode: OpenCode = (target, element) => { opener.current = element; setCode(target); };
  const closeCode = () => setCode(null);
  useEffect(() => {
    if (code || !opener.current) return;
    opener.current.focus();
    opener.current.scrollIntoView?.({ block: "center" });
    opener.current = null;
  }, [code]);

  const save = async () => {
    if (!confirm) return;
    setSaving(true);
    setSaveError("");
    try {
      await onSubmit(confirm, reviewTotal(confirm.items, data.criteria)!);
      form.reset(confirm);
      setConfirm(null);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Your review was not saved. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title={data.team}
        description={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><StatusBadge status="NEEDS_REVIEW" /><span>Submission <span className="font-mono text-[13px]">{data.submissionId}</span></span><span>Rubric version {data.rubricVersion}</span></span>}
      />
      <Notice tone="warning" className="mt-4">
        <p className="font-medium">Why this needs a person</p>
        <ul>{data.reasons.map((code) => <li key={code}>{REASON_TEXT[code]}</li>)}</ul>
      </Notice>
      {submitNote}

      <div className="mt-5 grid items-start gap-5 pb-16 xl:grid-cols-[minmax(0,1fr)_22rem] xl:pb-0">
        <div className="min-w-0">
          {code && <CodeViewer files={data.files} target={code} onClose={closeCode} />}
          <div className={code ? "hidden" : "grid gap-4"}>
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-md border bg-surface px-5 py-3 shadow-sm">
              <dl className="nums flex flex-wrap items-center gap-x-6 gap-y-2">
                {(["A", "B"] as Judge[]).map((j) => (
                  <div key={j} className="flex items-center gap-2"><dt><JudgeName judge={j} /></dt><dd className="text-xl font-semibold">{formatMark(round.judges[j].total)}</dd></div>
                ))}
                <div className="flex items-center gap-2"><dt className="text-muted">Gap</dt><dd className="text-xl font-semibold">{formatMark(gapBetween(round.judges.A.total, round.judges.B.total))}</dd></div>
              </dl>
              {data.rounds.length > 1 && (
                <Segmented legend="Round" hideLegend value={roundNo} onChange={setRoundNo} options={data.rounds.map((r) => ({ value: String(r.round), label: `Round ${r.round}` }))} />
              )}
            </div>
            <Segmented<Judge> className="md:hidden" legend="Judge" hideLegend value={tab} onChange={setTab}
              options={(["A", "B"] as Judge[]).map((j) => ({ value: j, label: <><JudgeMark judge={j} />Judge {j}</> }))} />

            {data.criteria.map((criterion, index) => {
              const gap = gaps[index]!;
              const biggest = gap === widest && gap > 0;
              return (
                <section key={criterion.id} aria-labelledby={`c-${criterion.id}`} className={cn("rounded-md border bg-surface shadow-sm", biggest && "border-warning")}>
                  <header className="border-b px-5 py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h2 id={`c-${criterion.id}`} className="text-base font-semibold">{criterion.name}</h2>
                      <span className="nums text-muted">out of {criterion.max}</span>
                      <span className="ml-auto">{biggest ? <Badge tone="warning">Biggest difference: {formatMark(gap)}</Badge> : <span className="nums text-[13px] text-muted">Difference {formatMark(gap)}</span>}</span>
                    </div>
                    <p className="text-[13px] text-muted">{criterion.description}</p>
                  </header>
                  <div className="grid md:grid-cols-2 md:divide-x">
                    {(["A", "B"] as Judge[]).map((j) => (
                      <div key={j} className={cn("min-w-0 px-5 py-4 md:block", tab !== j && "hidden")}>
                        <div className="mb-3 flex items-center justify-between">
                          <JudgeName judge={j} />
                          <span className="nums"><span className="text-lg font-semibold">{formatMark(round.judges[j].criteria[criterion.id]!.score)}</span> <span className="text-muted">/ {criterion.max}</span></span>
                        </div>
                        <JudgeColumn judge={j} result={round.judges[j].criteria[criterion.id]!} onOpen={openCode} />
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
        <ReviewForm form={form} criteria={data.criteria} latest={latest} onSubmit={setConfirm} />
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-3 border-t bg-surface px-4 py-2 xl:hidden">
        <p>Final total <span className="nums font-semibold">{liveTotal === null ? "–" : formatMark(liveTotal)}</span> <span className="text-muted">/ 100</span></p>
        <Button size="sm" onClick={() => { document.getElementById("final-marks")?.scrollIntoView({ block: "start" }); document.getElementById(`mark-${data.criteria[0]!.id}`)?.focus({ preventScroll: true }); }}>Go to final marks</Button>
      </div>

      <UnsavedChanges dirty={form.formState.isDirty && !saving} />
      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => { if (!open && !saving) { setConfirm(null); setSaveError(""); } }}
        title={`Submit a final score of ${confirm ? formatMark(reviewTotal(confirm.items, data.criteria)!) : ""}?`}
        description={`${data.team} will be marked as manually finalised. You can add a corrected review until the results are published.`}
        footer={<><Button disabled={saving} onClick={() => { setConfirm(null); setSaveError(""); }}>Go back</Button><Button variant="primary" loading={saving} onClick={save}>Submit review</Button></>}
      >
        {saveError && <Notice tone="danger" role="alert">{saveError}</Notice>}
      </Dialog>
    </>
  );
}
