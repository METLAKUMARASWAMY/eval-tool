import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, FolderOpen, Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader } from "@/components/ui/section";
import { EmptyState, Notice } from "@/components/ui/states";
import { HACKATHON_STATUS, type Hackathon, useHackathons } from "@/features/hackathon/data";
import { AppShell } from "@/layout/app-shell";
import { api } from "@/lib/api";
import { type Me, useLogout } from "@/lib/session";

const schema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(200, "Use at most 200 characters."),
  problem_statement: z.string().trim().min(1, "Describe what teams had to build.").max(20_000, "Use at most 20,000 characters."),
});

function CreateForm() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { name: "", problem_statement: "" } });
  const create = useMutation({
    mutationFn: (body: z.infer<typeof schema>) => api<Hackathon>("POST", "/hackathons", body),
    onSuccess: async (made) => {
      await client.invalidateQueries({ queryKey: ["hackathons"] });
      await navigate(`/h/${made.id}/rubric`);
    },
  });
  const { errors } = form.formState;
  return (
    <form noValidate className="grid gap-4" onSubmit={form.handleSubmit((values) => create.mutate(values))}>
      {create.error && <Notice tone="danger" role="alert">{create.error.message}</Notice>}
      <Field label="Name" error={errors.name?.message}>{(f) => <Input {...f} autoFocus {...form.register("name")} />}</Field>
      <Field label="Problem statement" hint="The judges read this with every project." error={errors.problem_statement?.message}>
        {(f) => <Textarea {...f} rows={6} {...form.register("problem_statement")} />}
      </Field>
      <Button type="submit" variant="primary" className="justify-self-end" loading={create.isPending}>Create hackathon</Button>
    </form>
  );
}

/** First page after sign-in. */
export function HomePage({ me }: { me: Me }) {
  const logout = useLogout();
  const list = useHackathons();
  const [creating, setCreating] = useState(false);
  const isAdmin = me.role === "ADMIN";
  const create = isAdmin && <Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden />New hackathon</Button>;
  return (
    <AppShell user={me} onSignOut={() => logout.mutate()} crumbs={[]}>
      <PageHeader title="Hackathons" description="Hackathons you have access to." action={create} />
      <div className="mt-5 rounded-md border bg-surface shadow-sm">
        <Loaded query={list} label="Loading hackathons">
          {({ items }) => items.length === 0 ? (
            <EmptyState icon={FolderOpen} title="No hackathons yet">
              {isAdmin ? "Create the first one to set its rubric and upload projects." : "Ask an Admin to add you to a hackathon."}
            </EmptyState>
          ) : (
            <ul className="divide-y">
              {items.map((h) => (
                <li key={h.id}>
                  <Link to={`/h/${h.id}/projects`} className="flex min-h-12 items-center gap-3 px-5 py-3 hover:bg-subtle">
                    <span className="min-w-0 flex-1 font-medium break-words">{h.name}</span>
                    <Badge>{HACKATHON_STATUS[h.status]}</Badge>
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Loaded>
      </div>
      <Dialog open={creating} onOpenChange={setCreating} title="New hackathon"><CreateForm /></Dialog>
    </AppShell>
  );
}
