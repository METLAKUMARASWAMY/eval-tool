import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/states";
import type { Hackathon } from "@/features/hackathon/data";
import { ProblemEditor, useProblemCheck } from "@/features/problem/problem-editor";
import { EMPTY_PROBLEM, problemWith } from "@/features/problem/types";
import { api } from "@/lib/api";

/** For a hackathon, or for a calibration set. */
export function CreateForm({ calibration = false }: { calibration?: boolean }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [value, setValue] = useState(EMPTY_PROBLEM);
  const [tried, setTried] = useState(false);
  const check = useProblemCheck(value.text);
  const create = useMutation({
    mutationFn: () => api<Hackathon>("POST", "/hackathons", { name: name.trim(), problem_statement: value.text, files: value.files, starter_from: value.starterFrom, confirmed: value.confirmed, is_calibration: calibration }),
    onSuccess: async (made) => {
      await client.invalidateQueries({ queryKey: ["hackathons"] });
      await navigate(`/h/${made.id}/rubric`);
    },
  });
  const nameError = !name.trim() ? "Enter a name." : name.trim().length > 200 ? "Use at most 200 characters." : "";
  const problem = problemWith(value, check.data);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!nameError && !problem) create.mutate();
  };
  return (
    <form noValidate className="grid grid-cols-[minmax(0,1fr)] gap-4" onSubmit={submit}>
      {create.error && <Notice tone="danger" role="alert">{create.error.message}</Notice>}
      <Field label="Name" error={tried && nameError ? nameError : undefined}>{(f) => <Input {...f} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <ProblemEditor value={value} onChange={setValue} check={check.data} error={tried && problem ? problem : undefined} />
      <Button type="submit" variant="primary" className="justify-self-end" disabled={value.reading} loading={create.isPending}>{calibration ? "Create set" : "Create hackathon"}</Button>
    </form>
  );
}
