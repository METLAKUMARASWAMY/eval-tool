import { zodResolver } from "@hookform/resolvers/zod";
import { useId } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "@/lib/zod";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldError, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/states";
import { type Decision, type MatchSide, useChange } from "@/features/hackathon/data";
import { api } from "@/lib/api";
import { formatDate, plural } from "@/lib/format";

export const MIN_REASON = 30;
const schema = z.object({
  decision: z.enum(["CLEAR", "DISQUALIFY"], "Choose a decision for this team."),
  reason: z.string().trim().min(MIN_REASON, `Write at least ${MIN_REASON} characters.`).max(4000, "Use at most 4,000 characters."),
});
type Values = z.infer<typeof schema>;
const CHOICES = [
  { value: "CLEAR", label: "Clear", text: "Not a copy. The project goes on to evaluation." },
  { value: "DISQUALIFY", label: "Disqualify", text: "The project is never evaluated. This is final." },
] as const;

export const DecisionList = ({ decisions }: { decisions: Decision[] }) => (
  <ul className="grid gap-3">
    {decisions.map((d) => (
      <li key={d.decided_at} className="grid justify-items-start gap-1">
        <Badge tone={d.decision === "CLEAR" ? "success" : "danger"}>{d.decision === "CLEAR" ? "Cleared" : "Disqualified"}</Badge>
        <p className="break-words whitespace-pre-line">{d.reason}</p>
        <p className="text-[13px] text-muted">{d.decided_by}, {formatDate(d.decided_at)}</p>
      </li>
    ))}
  </ul>
);

/** One decision for one team. The other team keeps its own form. */
export function DecisionForm({ hackathonId, side }: { hackathonId: string; side: MatchSide }) {
  const id = useId();
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { reason: "" } });
  const reason = useWatch({ control: form.control, name: "reason" }) ?? "";
  const decide = useChange(hackathonId, (values: Values) =>
    api("POST", `/hackathons/${hackathonId}/submissions/${side.id}/decision`, { ...values, match_ids: side.open_match_ids }));
  const { errors } = form.formState;
  const open = side.status === "ON_HOLD";
  return (
    <section aria-label={`Decision for ${side.team_name}`} className="grid content-start gap-3 rounded-md border bg-surface p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="min-w-0 text-base font-semibold break-words">{side.team_name}</h2><StatusBadge status={side.status} /></div>
      {side.decisions.length > 0 && <DecisionList decisions={side.decisions} />}
      {open && (
        <form noValidate className="grid gap-3" onSubmit={form.handleSubmit((values) => decide.mutate(values))}>
          {decide.error && <Notice tone="danger" role="alert">{decide.error.message}</Notice>}
          {side.open_match_ids.length > 1 && <Notice>This decision covers all {plural(side.open_match_ids.length, "match", "matches")} of this team.</Notice>}
          <fieldset aria-describedby={errors.decision ? `${id}-error` : undefined}>
            <legend className="mb-1.5 font-medium">Decision</legend>
            <div className="grid gap-2">
              {CHOICES.map((c) => (
                <label key={c.value} className="flex items-start gap-2.5 rounded-md border border-control px-3 py-2 has-checked:border-primary has-checked:bg-primary-soft">
                  <input type="radio" value={c.value} className="mt-1 accent-primary" {...form.register("decision")} />
                  <span><span className="font-medium">{c.label}</span><span className="block text-[13px] text-muted">{c.text}</span></span>
                </label>
              ))}
            </div>
            <FieldError id={`${id}-error`}>{errors.decision?.message}</FieldError>
          </fieldset>
          <Field label="Reason" hint={`${reason.trim().length} characters. At least ${MIN_REASON} are needed.`} error={errors.reason?.message}>
            {(f) => <Textarea {...f} rows={3} {...form.register("reason")} />}
          </Field>
          <Button type="submit" variant="primary" className="justify-self-start" loading={decide.isPending}>Save decision for {side.team_name.length > 24 ? "this team" : side.team_name}</Button>
        </form>
      )}
      {!open && side.decisions.length === 0 && <p className="text-muted">No decision is needed now.</p>}
    </section>
  );
}
