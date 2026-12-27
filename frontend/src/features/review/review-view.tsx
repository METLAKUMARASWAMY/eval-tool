import { zodResolver } from "@hookform/resolvers/zod";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useBlocker } from "react-router";
import { type Status, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { PageHeader } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import type { OpenCode } from "@/features/review/judge-column";
import { JudgeResults } from "@/features/review/judge-results";
import { ReviewForm } from "@/features/review/review-form";
import { type ReviewValues, reviewSchema, reviewTotal, startingItems } from "@/features/review/rules";
import { type CodeTarget, REASON_TEXT, type ReviewData } from "@/features/review/types";
import { formatMark } from "@/lib/marks";

interface Props {
  data: ReviewData;
  status?: Status;
  /** The current review, when it is being changed. */
  previous?: ReviewValues;
  /** Shows the lines that a judge quoted. */
  code: (target: CodeTarget, onClose: () => void) => ReactNode;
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

export function ReviewView({ data, status = "NEEDS_REVIEW", previous, code: showCode, onSubmit, submitNote }: Props) {
  const latest = data.rounds.at(-1);
  const [code, setCode] = useState<CodeTarget | null>(null);
  const [confirm, setConfirm] = useState<ReviewValues | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const opener = useRef<HTMLElement | null>(null);

  const form = useForm<ReviewValues>({
    resolver: zodResolver(reviewSchema(data.criteria, latest)),
    defaultValues: previous ?? { start: "EMPTY", items: startingItems("EMPTY", data.criteria, latest), justification: "" },
    mode: "onTouched",
  });
  const items = useWatch({ control: form.control, name: "items" });
  const liveTotal = reviewTotal(items, data.criteria);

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
        description={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><StatusBadge status={status} /><span>Submission <span className="font-mono text-[13px]">{data.submissionId}</span></span><span>Rubric version {data.rubricVersion}</span></span>}
      />
      <Notice tone="warning" className="mt-4">
        <p className="font-medium">Why this needs a person</p>
        <ul>{data.reasons.map((code) => <li key={code}>{REASON_TEXT[code]}</li>)}</ul>
      </Notice>
      {submitNote}

      <div className="mt-5 grid items-start gap-5 pb-16 xl:grid-cols-[minmax(0,1fr)_22rem] xl:pb-0">
        <div className="min-w-0">
          {code && showCode(code, closeCode)}
          <div className={code ? "hidden" : "grid gap-4"}>
            {data.rounds.length > 0 ? <JudgeResults criteria={data.criteria} rounds={data.rounds} onOpen={openCode} />
              : <Notice>The judges were never called for this project, so there are no marks to start from.</Notice>}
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
