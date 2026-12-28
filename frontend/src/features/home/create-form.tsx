import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/states";
import type { Hackathon } from "@/features/hackathon/data";
import { api } from "@/lib/api";

const schema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(200, "Use at most 200 characters."),
  problem_statement: z.string().trim().min(1, "Describe what teams had to build.").max(20_000, "Use at most 20,000 characters."),
});

/** For a hackathon, or for a calibration set. */
export function CreateForm({ calibration = false }: { calibration?: boolean }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { name: "", problem_statement: "" } });
  const create = useMutation({
    mutationFn: (body: z.infer<typeof schema>) => api<Hackathon>("POST", "/hackathons", { ...body, is_calibration: calibration }),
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
      <Button type="submit" variant="primary" className="justify-self-end" loading={create.isPending}>{calibration ? "Create set" : "Create hackathon"}</Button>
    </form>
  );
}
