import { useState } from "react";
import { type UseFormReturn, useWatch } from "react-hook-form";
import { type Judge, JudgeMark } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, FieldError, Input, Textarea } from "@/components/ui/field";
import { Segmented } from "@/components/ui/segmented";
import { MIN_JUSTIFICATION, type ReviewValues, type Start, judgeMark, needsReason, possibleStarts, reviewTotal, startingItems } from "@/features/review/rules";
import type { Criterion, ShownRound } from "@/features/review/types";
import { formatMark } from "@/lib/marks";

interface Props {
  form: UseFormReturn<ReviewValues>;
  criteria: Criterion[];
  latest: ShownRound | undefined;
  onSubmit: (values: ReviewValues) => void;
}

export function ReviewForm({ form, criteria, latest, onSubmit }: Props) {
  const { register, control, formState: { errors, isSubmitting } } = form;
  const values = useWatch({ control }) as ReviewValues;
  const [pendingStart, setPendingStart] = useState<Start | null>(null);
  const total = reviewTotal(values.items, criteria);
  const starts = possibleStarts(criteria, latest);
  const problems = Object.keys(errors.items ?? {}).length + (errors.justification ? 1 : 0);

  const applyStart = (start: Start) => {
    form.reset({ start, items: startingItems(start, criteria, latest), justification: form.getValues("justification") });
    setPendingStart(null);
  };
  const touched = criteria.some(({ id }) => {
    const initial = startingItems(values.start, criteria, latest)[id]!;
    return values.items[id]!.mark !== initial.mark || values.items[id]!.reason !== "";
  });

  return (
    <form
      id="final-marks"
      noValidate
      aria-label="Final marks"
      onSubmit={form.handleSubmit(onSubmit)}
      className="flex scroll-mt-20 flex-col rounded-md border bg-surface shadow-sm xl:sticky xl:top-[4.5rem] xl:max-h-[calc(100dvh-5.5rem)]"
    >
      <div className="border-b px-4 py-3">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold">Final marks</h2>
          <p role="status" className="text-muted">
            <span className="sr-only">Total </span>
            <span className="nums text-xl font-semibold text-text">{total === null ? "–" : formatMark(total)}</span> / 100
          </p>
        </div>
        {latest && starts.length > 1 && <Segmented<Start>
          legend={`Start from round ${latest.round} marks`}
          value={values.start}
          onChange={(start) => (touched ? setPendingStart(start) : applyStart(start))}
          options={starts.map((value) => ({ value, label: value === "EMPTY" ? "Empty" : `Judge ${value}` }))}
        />}
        <p className="mt-2 text-[13px] text-muted">The team can read your reasons after publishing.</p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4" tabIndex={-1}>
        <ul className="divide-y">
          {criteria.map(({ id, name, max }) => {
            const error = errors.items?.[id];
            const reasonNeeded = needsReason(values.start, id, values.items[id]!.mark, latest);
            return (
              <li key={id} className="py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <label htmlFor={`mark-${id}`} className="font-medium">{name}</label>
                    {latest && <p className="nums flex items-center gap-2.5 text-[13px] text-muted">
                      {(["A", "B"] as Judge[]).map((j) => { const mark = judgeMark(latest, j, id); return (
                        <span key={j} className="inline-flex items-center gap-1"><JudgeMark judge={j} className="size-4 text-[10px]" /><span className="sr-only">Judge {j}: </span>{mark === undefined ? "none" : formatMark(mark)}</span>
                      ); })}
                    </p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Input id={`mark-${id}`} inputMode="decimal" autoComplete="off" className="nums w-18 text-right" aria-invalid={error?.mark ? true : undefined} aria-describedby={error?.mark ? `mark-${id}-error` : undefined} {...register(`items.${id}.mark`)} />
                    <span className="nums w-9 text-muted">/ {max}</span>
                  </div>
                </div>
                <FieldError id={`mark-${id}-error`}>{error?.mark?.message}</FieldError>
                {reasonNeeded && (
                  <Field className="mt-2" label={<span className="text-[13px]">Reason for this mark<span className="sr-only">: {name}</span></span>} error={error?.reason?.message}>
                    {(field) => <Textarea {...field} rows={2} className="min-h-14" {...register(`items.${id}.reason`)} />}
                  </Field>
                )}
              </li>
            );
          })}
          <li className="py-3">
            <Field label="Overall justification" hint={`Internal, the team never sees it. ${values.justification.trim().length} of at least ${MIN_JUSTIFICATION} characters.`} error={errors.justification?.message}>
              {(field) => <Textarea {...field} rows={3} {...register("justification")} />}
            </Field>
          </li>
        </ul>
      </div>

      <div className="border-t px-4 py-3">
        <div role="alert">{problems > 0 && <p className="mb-2 text-[13px] text-danger">{problems === 1 ? "1 item needs" : `${problems} items need`} attention above.</p>}</div>
        <Button type="submit" variant="primary" className="w-full" loading={isSubmitting}>Submit review</Button>
      </div>

      <Dialog
        open={pendingStart !== null}
        onOpenChange={(open) => !open && setPendingStart(null)}
        title="Replace the marks you entered?"
        description="Your changed marks and their reasons will be cleared. Your overall justification stays."
        footer={<><Button onClick={() => setPendingStart(null)}>Keep my marks</Button><Button variant="primary" onClick={() => pendingStart && applyStart(pendingStart)}>Replace marks</Button></>}
      />
    </form>
  );
}
