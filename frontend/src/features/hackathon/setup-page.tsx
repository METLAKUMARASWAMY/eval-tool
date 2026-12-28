import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router";
import { z } from "@/lib/zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Field, Input, Select } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader, Panel } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import { HACKATHON_STATUS, type Member, type Page, type Setup, useChange, useHackathonData } from "@/features/hackathon/data";
import { CompareAgain, mustConfirm } from "@/features/hackathon/compare-again";
import { ProblemPanel } from "@/features/problem/problem-panel";
import { ZipPicker } from "@/features/projects/zip-picker";
import { api, uploadFile } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/session";
import { usePage } from "@/routes";

const schema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(200, "Use at most 200 characters."),
  similarity_threshold: z.string().trim().refine((v) => /^\d+$/.test(v) && Number(v) >= 10 && Number(v) <= 100, "Enter a whole number from 10 to 100."),
});

function Details({ setup }: { setup: Setup }) {
  const locked = setup.status === "PUBLISHED";
  const form = useForm({
    resolver: zodResolver(schema),
    values: { name: setup.name, similarity_threshold: String(setup.similarity_threshold) },
    resetOptions: { keepDirtyValues: true },
  });
  const save = useChange(setup.id, (v: z.infer<typeof schema>) =>
    api<Setup>("PATCH", `/hackathons/${setup.id}`, { ...v, similarity_threshold: Number(v.similarity_threshold) }),
  (_, values) => form.reset(values));
  const { errors, isDirty } = form.formState;
  return (
    <Panel title="Details">
      <form noValidate className="grid gap-4" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
        {save.error && <Notice tone="danger" role="alert">{save.error.message}</Notice>}
        <Field label="Name" error={errors.name?.message}>{(f) => <Input {...f} disabled={locked} {...form.register("name")} />}</Field>
        <Field label="Similarity limit (%)" error={errors.similarity_threshold?.message}
          hint={setup.checked ? "Projects were already compared with this limit, so it cannot change." : "Two projects at or above this limit are put on hold. 50 is a good start."}>
          {(f) => <Input {...f} inputMode="numeric" className="w-24" disabled={locked || setup.checked} {...form.register("similarity_threshold")} />}
        </Field>
        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!isDirty}>Save details</Button>
          <span role="status" className="text-muted">{save.isSuccess && !isDirty ? "Saved" : ""}</span>
        </div>
      </form>
    </Panel>
  );
}

function StatusPanel({ setup }: { setup: Setup }) {
  const [closing, setClosing] = useState(false);
  const open = useChange(setup.id, () => api("POST", `/hackathons/${setup.id}/open`));
  const close = useChange(setup.id, () => api("POST", `/hackathons/${setup.id}/close`), () => setClosing(false));
  return (
    <Panel title="Submissions" action={<Badge>{HACKATHON_STATUS[setup.status]}</Badge>}>
      <div className="grid justify-items-start gap-3">
        {open.error && <Notice tone="danger" role="alert">{open.error.message}</Notice>}
        {setup.status === "DRAFT" && <><p className="text-muted">Open the hackathon when you are ready to upload projects.</p><Button variant="primary" loading={open.isPending} onClick={() => open.mutate()}>Open for uploads</Button></>}
        {setup.status === "OPEN" && <><p className="text-muted">Close submissions when every project is uploaded. Only then are the projects compared with each other.</p><Button variant="primary" onClick={() => setClosing(true)}>Close submissions</Button></>}
        {setup.status === "CLOSED" && <p className="text-muted">Closed {setup.closed_at && formatDate(setup.closed_at)}. You can still accept a late project on the <Link className="text-primary underline underline-offset-3" to="../upload">Upload</Link> page. It is compared with all others first.</p>}
        {setup.status === "PUBLISHED" && <p className="text-muted">The results are published, so nothing can change.</p>}
      </div>
      <ConfirmDialog open={closing} onClose={() => { setClosing(false); close.reset(); }} title="Close submissions?" confirm="Close submissions" busy={close.isPending} error={close.error} onConfirm={() => close.mutate()}>
        All projects are then compared with each other. You cannot open submissions again, but you can still accept late projects.
      </ConfirmDialog>
    </Panel>
  );
}

const STARTER = { NONE: ["None", "neutral"], PROCESSING: ["Processing", "info"], READY: ["Ready", "success"], FAILED: ["Failed", "danger"] } as const;

function Starter({ setup }: { setup: Setup }) {
  const path = `/hackathons/${setup.id}/starter`;
  const [progress, setProgress] = useState<number>();
  const send = useChange(setup.id, ({ file, again }: { file: File; again: string }) => uploadFile<Setup>("PUT", path + again, file, { "X-File-Name": file.name }, setProgress));
  const remove = useChange(setup.id, (again: string) => api("DELETE", path + again));
  const error = send.error ?? remove.error;
  const [label, tone] = STARTER[setup.starter_state];
  const locked = setup.status === "PUBLISHED";
  // The new file, or null to remove the old one. Asked only when projects were compared before.
  const [asking, setAsking] = useState<File | null | undefined>();
  const apply = (file: File | null, confirmed: boolean) => {
    const again = confirmed ? "?compare_again=true" : "";
    const onError = (e: Error) => { if (mustConfirm(e)) setAsking(file); };
    setAsking(undefined); send.reset(); remove.reset();
    if (file) send.mutate({ file, again }, { onError }); else remove.mutate(again, { onError });
  };
  const choose = (file: File | null) => (setup.checked ? setAsking(file) : apply(file, false));
  return (
    <Panel title="Starter code" description="Code you gave to every team. It is ignored when projects are compared." action={<Badge tone={tone}>{label}</Badge>}>
      <div className="grid gap-3">
        {error && !mustConfirm(error) && <Notice tone="danger" role="alert">{error.message}</Notice>}
        {setup.starter_problem && <Notice tone="danger">{setup.starter_problem}</Notice>}
        {setup.starter_file_name && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 font-medium break-all">{setup.starter_file_name}</span>
            {!locked && <Button size="sm" loading={remove.isPending} onClick={() => choose(null)}>Remove</Button>}
          </div>
        )}
        {locked ? <p className="text-muted">The results are published, so this cannot change.</p>
          : send.isPending ? <progress aria-label="Uploading the starter code" className="h-2 w-full accent-primary" value={progress} />
            : <ZipPicker label={setup.starter_file_name ? "Replace the ZIP" : "Choose a ZIP"} onFiles={([file]) => file && choose(file)} />}
      </div>
      <CompareAgain open={asking !== undefined} onClose={() => setAsking(undefined)} confirm={asking ? "Use this starter code" : "Remove starter code"} busy={false} onConfirm={() => apply(asking ?? null, true)} />
    </Panel>
  );
}

function Members({ id }: { id: string }) {
  const members = useHackathonData<Member[]>(id, "/members");
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<Page<Member>>("GET", "/users?page_size=100") });
  const [chosen, setChosen] = useState("");
  const add = useChange(id, (user: string) => api("PUT", `/hackathons/${id}/members/${user}`), () => setChosen(""));
  const remove = useChange(id, (user: string) => api("DELETE", `/hackathons/${id}/members/${user}`));
  const error = add.error ?? remove.error;
  return (
    <Panel title="People" description="Reviewers and Viewers who can open this hackathon. Admins can open all of them." flush>
      <Loaded query={members} label="Loading people">
        {(rows) => {
          const free = (users.data?.items ?? []).filter((u) => u.role !== "ADMIN" && u.is_active && !rows.some((m) => m.id === u.id));
          return (
            <>
              {error && <Notice tone="danger" role="alert" className="mx-5 mb-3">{error.message}</Notice>}
              {rows.length > 0 && (
                <ul className="divide-y border-t">
                  {rows.map((m) => (
                    <li key={m.id} className="flex items-center gap-3 px-5 py-2.5">
                      <div className="min-w-0 flex-1"><p className="font-medium break-words">{m.name}</p><p className="text-[13px] break-all text-muted">{m.email}</p></div>
                      <Badge>{ROLE_LABEL[m.role]}</Badge>
                      <Button size="sm" onClick={() => remove.mutate(m.id)} aria-label={`Remove ${m.name}`}>Remove</Button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="border-t px-5 py-4">
                {free.length ? (
                  <div className="flex items-end gap-2">
                    <Field label="Add a person" className="min-w-0 flex-1">
                      {(f) => <Select {...f} value={chosen} onChange={(e) => setChosen(e.target.value)}><option value="">Choose</option>{free.map((u) => <option key={u.id} value={u.id}>{u.name} ({ROLE_LABEL[u.role]})</option>)}</Select>}
                    </Field>
                    <Button disabled={!chosen} loading={add.isPending} onClick={() => add.mutate(chosen)}>Add</Button>
                  </div>
                ) : <p className="text-muted">There are no other Reviewer or Viewer accounts to add.</p>}
              </div>
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}

export function SetupPage() {
  const { hackathon } = usePage();
  const setup = useHackathonData<Setup>(hackathon.id, "/setup", { refetchInterval: 5000 });
  return (
    <>
      <PageHeader title="Setup" />
      <div className="mt-5">
        <Loaded query={setup} label="Loading the setup">
          {(data) => (
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <Details setup={data} />
              <div className="grid gap-4"><StatusPanel setup={data} /><Starter setup={data} />{!hackathon.is_calibration && <Members id={data.id} />}</div>
              <div id="problem" className="scroll-mt-20 lg:col-span-2"><ProblemPanel /></div>
            </div>
          )}
        </Loaded>
      </div>
    </>
  );
}
