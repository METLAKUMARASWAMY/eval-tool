import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { Notice } from "@/components/ui/states";
import { PlanTable } from "@/features/evaluation/evaluation-panel";
import { type Evaluation, type Rubric, useChange, useHackathonData } from "@/features/hackathon/data";
import { ApiError, api } from "@/lib/api";
import { plural } from "@/lib/format";
import { usePage } from "@/routes";

const SHORTEST = 30;

interface Props { rubric: Rubric; hasActive: boolean; disabled?: boolean; describedBy?: string; before?: () => Promise<void> }

/** Activates a version. If projects were marked with another one, the server asks for a second confirmation. */
export function ActivateRubric({ rubric, hasActive, disabled, describedBy, before }: Props) {
  const { hackathon } = usePage();
  const [step, setStep] = useState<"ask" | "again" | null>(null);
  const [reason, setReason] = useState("");
  const evaluation = useHackathonData<Evaluation>(hackathon.id, "/evaluation", { enabled: step === "again" });
  const send = useChange(hackathon.id, async (body?: { projects: number; reason: string }) => {
    await before?.();
    return api("POST", `/hackathons/${hackathon.id}/rubrics/${rubric.id}/activate`, body);
  }, () => setStep(null));
  const close = () => { setStep(null); setReason(""); send.reset(); };
  const first = () => send.mutate(undefined, {
    onError: (error) => {
      if (!(error instanceof ApiError) || error.code !== "CONFIRM_REEVALUATION") return;
      send.reset();
      setStep("again");
    },
  });
  const missing = SHORTEST - reason.trim().length;
  return (
    <>
      <Button variant="primary" disabled={disabled} aria-describedby={describedBy} onClick={() => setStep("ask")}>Activate</Button>
      <ConfirmDialog open={step === "ask"} onClose={close} title={`Activate version ${rubric.version}?`} confirm="Activate" busy={send.isPending} error={send.error} onConfirm={first}>
        Every project in this hackathon is marked with it. {hasActive && "The rubric that is active now is archived."}
      </ConfirmDialog>
      <Dialog open={step === "again"} onOpenChange={(open) => !open && close()} title="Evaluate all projects again?" description="Projects were already marked with another version. Versions are never mixed, so all of them start again from round 1. The old results and all reviews by people are kept but no longer count.">
        <Loaded query={evaluation} label="Loading the numbers">
          {({ plan_again: plan, reevaluation_round }) => (
            <div className="grid gap-4">
              {send.error && <Notice tone="danger" role="alert">{send.error.message}</Notice>}
              <PlanTable plan={plan} twoRounds={reevaluation_round} />
              <Field label="Why does the rubric change?" hint={missing > 0 ? `Write at least ${SHORTEST} characters. ${missing} more to go.` : "It is saved in the audit log."}>{(f) => <Textarea {...f} rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
              <div className="flex flex-wrap justify-end gap-2">
                <Button disabled={send.isPending} onClick={close}>Cancel</Button>
                <Button variant="danger" loading={send.isPending} disabled={missing > 0} onClick={() => send.mutate({ projects: plan.projects, reason: reason.trim() })}>{plan.projects ? `Activate and evaluate ${plural(plan.projects, "project")} again` : "Activate"}</Button>
              </div>
            </div>
          )}
        </Loaded>
      </Dialog>
    </>
  );
}
