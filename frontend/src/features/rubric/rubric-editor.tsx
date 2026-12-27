import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { useBlocker } from "react-router";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/states";
import { type Rubric, useChange } from "@/features/hackathon/data";
import { EMPTY, type RubricValues, problemsOf, rubricSchema, shortMark, toValues, totalOf } from "@/features/rubric/rules";
import { api } from "@/lib/api";
import { usePage } from "@/routes";

const GUIDES = [["low", "Low marks when"], ["medium", "Medium marks when"], ["high", "High marks when"]] as const;

export function RubricEditor({ rubric, hasActive }: { rubric: Rubric; hasActive: boolean }) {
  const { hackathon } = usePage();
  const [asking, setAsking] = useState<"activate" | "archive" | "delete" | null>(null);
  const form = useForm<RubricValues>({ resolver: zodResolver(rubricSchema), defaultValues: toValues(rubric.criteria) });
  const rows = useFieldArray({ control: form.control, name: "criteria" });
  const values = useWatch({ control: form.control }) as RubricValues;
  const { errors, isDirty } = form.formState;
  const problems = problemsOf(values.criteria);
  const total = totalOf(values.criteria);
  const active = rubric.status === "ACTIVE";
  const path = `/hackathons/${hackathon.id}/rubrics/${rubric.id}`;

  const put = (v: RubricValues) => api<Rubric>("PUT", path, { criteria: v.criteria });
  const save = useChange(hackathon.id, put, (_, sent) => form.reset(sent));
  const act = useChange(hackathon.id, async (action: "activate" | "archive" | "delete") => {
    if (action === "delete") return api("DELETE", path);
    if (action === "activate" && form.formState.isDirty) {
      const now = form.getValues();
      await put(now);
      form.reset(now);
    }
    return api("POST", `${path}/${action}`);
  }, () => setAsking(null));

  const blocker = useBlocker(({ currentLocation, nextLocation }) => isDirty && !act.isPending && currentLocation.pathname + currentLocation.search !== nextLocation.pathname + nextLocation.search);
  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);
  const close = () => { setAsking(null); act.reset(); };

  return (
    <form noValidate aria-label={`Rubric version ${rubric.version}`} className="grid gap-4" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
      <ol className="grid gap-4">
        {rows.fields.map((row, index) => {
          const error = errors.criteria?.[index];
          const name = values.criteria[index]?.name.trim() || `criterion ${index + 1}`;
          return (
            <li key={row.id}>
              <fieldset className="rounded-md border bg-surface p-5 shadow-sm">
                <legend className="sr-only">Criterion {index + 1}</legend>
                <div className="grid gap-4">
                  <div className="flex flex-wrap items-start gap-4">
                    <Field label="Name" error={error?.name?.message} className="min-w-0 flex-1 basis-56">{(f) => <Input {...f} {...form.register(`criteria.${index}.name`)} />}</Field>
                    <Field label="Marks" error={error?.max_marks?.message} className="w-24">{(f) => <Input {...f} inputMode="decimal" autoComplete="off" className="nums text-right" {...form.register(`criteria.${index}.max_marks`)} />}</Field>
                    <div className="flex sm:mt-[1.6875rem]">
                      <Button size="icon" variant="ghost" disabled={index === 0} aria-label={`Move ${name} up`} onClick={() => rows.move(index, index - 1)}><ArrowUp /></Button>
                      <Button size="icon" variant="ghost" disabled={index === rows.fields.length - 1} aria-label={`Move ${name} down`} onClick={() => rows.move(index, index + 1)}><ArrowDown /></Button>
                      <Button size="icon" variant="ghost" aria-label={`Remove ${name}`} onClick={() => rows.remove(index)}><Trash2 /></Button>
                    </div>
                  </div>
                  <Field label="What to look at" error={error?.description?.message}>{(f) => <Textarea {...f} rows={2} {...form.register(`criteria.${index}.description`)} />}</Field>
                  <div className="grid gap-4 md:grid-cols-3">
                    {GUIDES.map(([key, label]) => <Field key={key} label={label} error={error?.[key]?.message}>{(f) => <Textarea {...f} rows={3} {...form.register(`criteria.${index}.${key}`)} />}</Field>)}
                  </div>
                </div>
              </fieldset>
            </li>
          );
        })}
      </ol>
      <Button className="justify-self-start" disabled={rows.fields.length >= 50} onClick={() => rows.append(EMPTY)}><Plus aria-hidden />Add criterion</Button>

      <div className="sticky bottom-0 z-10 -mx-4 grid gap-3 border-t bg-surface px-4 py-3 sm:mx-0 sm:rounded-md sm:border sm:px-5">
        {save.error && <Notice tone="danger" role="alert">{save.error.message}</Notice>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p role="status" className="mr-auto"><span className="text-muted">Total </span><span className={`nums text-lg font-semibold ${total === 100 ? "text-success" : "text-danger"}`}>{shortMark(total)}</span><span className="text-muted"> / 100{isDirty ? ". Not saved yet" : save.isSuccess ? ". Saved" : ""}</span></p>
          {active ? <Button onClick={() => setAsking("archive")}>Archive</Button> : <Button onClick={() => setAsking("delete")}>Delete draft</Button>}
          <Button type="submit" variant={active ? "primary" : "secondary"} loading={save.isPending} disabled={!isDirty || (active && problems.length > 0)}>{active ? "Save changes" : "Save draft"}</Button>
          {!active && <Button variant="primary" disabled={problems.length > 0} aria-describedby={problems.length ? "rubric-problems" : undefined} onClick={() => setAsking("activate")}>Activate</Button>}
        </div>
        {problems.length > 0 && (
          <div id="rubric-problems" className="max-h-28 overflow-y-auto text-[13px]" tabIndex={0} role="region" aria-label="What is missing">
            <p className="font-medium">{active ? "The active rubric must stay complete:" : "Before you can activate it:"}</p>
            <ul className="list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
          </div>
        )}
      </div>

      <ConfirmDialog open={asking === "activate"} onClose={close} title={`Activate version ${rubric.version}?`} confirm="Activate" busy={act.isPending} error={act.error} onConfirm={() => act.mutate("activate")}>
        Every project in this hackathon is marked with it. {hasActive && "The rubric that is active now is archived."}
      </ConfirmDialog>
      <ConfirmDialog open={asking === "archive"} onClose={close} title="Archive the active rubric?" confirm="Archive" busy={act.isPending} error={act.error} onConfirm={() => act.mutate("archive")}>
        This hackathon then has no active rubric, so nothing can be evaluated until you activate another one.
      </ConfirmDialog>
      <ConfirmDialog open={asking === "delete"} onClose={close} title="Delete this draft?" confirm="Delete draft" danger busy={act.isPending} error={act.error} onConfirm={() => act.mutate("delete")}>
        You cannot undo this.
      </ConfirmDialog>
      <Dialog open={blocker.state === "blocked"} onOpenChange={(open) => !open && blocker.reset?.()} title="Leave without saving?" description="Your changes to this rubric are not saved."
        footer={<><Button onClick={() => blocker.reset?.()}>Stay here</Button><Button variant="danger" onClick={() => blocker.proceed?.()}>Leave without saving</Button></>} />
    </form>
  );
}
