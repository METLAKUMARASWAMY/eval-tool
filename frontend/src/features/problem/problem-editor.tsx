import { useQuery } from "@tanstack/react-query";
import { FileText, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/states";
import { DocumentChoice, FileList, type Item } from "@/features/problem/file-list";
import { ACCEPT, type OriginalFile, type ProblemCheck, type ProblemFile, type ProblemPart, type ProblemValue, compose, isAccepted, joinTexts } from "@/features/problem/types";
import { ZipPicker } from "@/features/projects/zip-picker";
import { api, uploadFile } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatSize, plural } from "@/lib/format";

let nextKey = 0;

/** The length of the text, counted by the server a moment after the last change. */
export function useProblemCheck(text: string, hackathonId?: string) {
  const [settled, setSettled] = useState(text);
  useEffect(() => { const timer = setTimeout(() => setSettled(text), 700); return () => clearTimeout(timer); }, [text]);
  const check = useQuery({
    queryKey: ["problem-check", hackathonId ?? "", settled], enabled: Boolean(settled.trim()), staleTime: 30_000, placeholderData: (old) => old,
    queryFn: () => api<ProblemCheck>("POST", "/problem-check", { text: settled, ...(hackathonId && { hackathon_id: hackathonId }) }),
  });
  /** False while the numbers still belong to an older text. */
  return { data: settled.trim() ? check.data : undefined, isCurrent: settled === text && !check.isFetching && !check.isPlaceholderData, error: check.error };
}

interface Props {
  value: ProblemValue;
  onChange: (value: ProblemValue) => void;
  check?: ProblemCheck;
  /** Files of the saved version. */
  saved?: OriginalFile[];
  error?: string;
  rows?: number;
}

/** Type the problem statement, or read it from files. Nothing is saved here. */
export function ProblemEditor({ value, onChange, check, saved = [], error, rows = 10 }: Props) {
  const [items, setItems] = useState<Item[]>([]);
  const [order, setOrder] = useState<string[]>([]);
  const [off, setOff] = useState(new Set<string>());
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState("");
  const latest = useRef(value);
  latest.current = value;
  const change = (part: Partial<ProblemValue>) => onChange({ ...latest.current, ...part });
  const update = (key: number, part: Partial<Item>) => setItems((all) => all.map((i) => (i.key === key ? { ...i, ...part } : i)));

  const send = async (item: Item) => {
    if (!isAccepted(item.file.name)) return update(item.key, { state: "failed", message: "Use a PDF, DOCX, TXT, MD, CSV or ZIP file." });
    update(item.key, { state: "sending", progress: 0, message: undefined, id: undefined, data: undefined });
    try {
      const made = await uploadFile<ProblemFile>("POST", "/problem-files", item.file, { "X-File-Name": item.file.name }, (progress) => update(item.key, { progress }));
      update(item.key, { state: "reading", id: made.id });
    } catch (e) {
      update(item.key, { state: "failed", message: (e as Error).message });
    }
  };
  const add = (files: File[]) => {
    const fresh = files.map((file): Item => ({ key: nextKey++, file, state: "sending", progress: 0 }));
    setItems((all) => [...all, ...fresh]);
    setMessage("");
    // One after the other, so a bad file never stops the others.
    void fresh.reduce((before, item) => before.then(() => send(item)), Promise.resolve());
  };

  const waiting = items.filter((i) => i.state === "reading").map((i) => i.id!);
  const reading = useQuery({
    queryKey: ["problem-files", ...waiting], enabled: waiting.length > 0, refetchInterval: 1500, gcTime: 0,
    queryFn: () => api<ProblemFile[]>("GET", `/problem-files?${waiting.map((id) => `id=${id}`).join("&")}`),
  });
  useEffect(() => {
    const ready = reading.data?.filter((f) => f.state === "READY" || f.state === "FAILED") ?? [];
    if (!ready.length) return;
    setItems((all) => all.map((i) => {
      const data = i.state === "reading" ? ready.find((f) => f.id === i.id) : undefined;
      return data ? { ...i, data, state: data.state === "READY" ? "done" : "failed", message: data.problem ?? undefined } : i;
    }));
    const ids = ready.flatMap((f) => (f.state === "FAILED" ? [] : f.kind === "ZIP" ? f.parts.map((p) => p.id) : [f.id]));
    setOrder((old) => [...old, ...ids.filter((id) => !old.includes(id))]);
  }, [reading.data]);

  const documents = new Map(items.flatMap((i): [string, ProblemPart][] => (i.state !== "done" || !i.data ? [] : i.data.kind === "ZIP" ? i.data.parts.map((p) => [p.id, p]) : [[i.data.id, i.data]])));
  const parts = order.flatMap((id) => documents.get(id) ?? []);
  const chosen = parts.filter((p) => p.state === "READY" && !off.has(p.id));
  const inBox = chosen.length > 0 && chosen.every((p) => value.files.includes(p.id));
  const insert = (replace: boolean) => {
    const ids = chosen.map((p) => p.id);
    const text = compose(chosen);
    change({ text: replace ? text : joinTexts(latest.current.text, text), files: replace ? ids : [...latest.current.files.filter((f) => !ids.includes(f)), ...ids], confirmed: false });
    setAsking(false);
    setMessage(`The text of ${plural(ids.length, "file")} is in the box. Check it below.`);
  };
  const remove = (item: Item) => {
    const ids = [item.id, ...(item.data?.parts.map((p) => p.id) ?? [])];
    setItems((all) => all.filter((i) => i.key !== item.key));
    if (latest.current.files.some((f) => ids.includes(f)) || latest.current.starterFrom === item.id) {
      change({ files: latest.current.files.filter((f) => !ids.includes(f)), ...(latest.current.starterFrom === item.id && { starterFrom: null }) });
      setMessage("The file is removed. Text that is already in the box stays there until you delete it.");
    }
    // If this fails, the server deletes unused files after a day.
    if (item.id) void api("DELETE", `/problem-files/${item.id}`).catch(() => undefined);
  };
  const kept = saved.filter((f) => value.files.includes(f.id));
  const tooLong = check && check.tokens > check.limit;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <ZipPicker multiple accept={ACCEPT} icon={FileText} label="Add files or drop them here" hint="PDF, DOCX, TXT, MD, CSV or a ZIP. Up to 20 MB each. Optional" onFiles={add} />
      {kept.length > 0 && (
        <div>
          <p className="mb-1.5 font-medium">Files of the saved text</p>
          <ul className="divide-y rounded-md border">
            {kept.map((f) => <li key={f.id} className="flex items-center gap-3 px-3 py-1.5"><span className="min-w-0 flex-1 break-all">{f.name} <span className="text-[13px] text-muted">{formatSize(f.size_bytes)}</span></span><Button size="icon" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => { change({ files: value.files.filter((x) => x !== f.id), confirmed: false }); setMessage("The file is removed. Its text stays in the box until you delete it."); }}><Trash2 aria-hidden /></Button></li>)}
          </ul>
        </div>
      )}
      {items.length > 0 && <FileList items={items} starterFrom={value.starterFrom} onStarter={(id) => change({ starterFrom: id })} onRetry={(i) => void send(i)} onRemove={remove} />}
      {reading.error && <Notice tone="danger" role="alert">{reading.error.message}</Notice>}
      {parts.length > 0 && (
        <>
          <DocumentChoice parts={parts} off={off} onToggle={(id) => setOff((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; })}
            onMove={(index, by) => setOrder(() => { const ids = parts.map((p) => p.id); [ids[index], ids[index + by]] = [ids[index + by]!, ids[index]!]; return ids; })} />
          <Button variant={inBox ? "secondary" : "primary"} className="justify-self-start" disabled={!chosen.length} onClick={() => (value.text.trim() ? setAsking(true) : insert(true))}>Put the text of {plural(chosen.length, "file")} into the box</Button>
        </>
      )}
      {message && <Notice role="status">{message}</Notice>}
      <Field label="Problem statement" hint="Both judges get exactly this text with every project. They never get the files." error={error}>
        {(f) => <Textarea {...f} rows={rows} className="font-[inherit]" value={value.text} onChange={(e) => change({ text: e.target.value, confirmed: false })} />}
      </Field>
      {check && (
        <p className={cn("nums -mt-2 text-[13px]", tooLong ? "font-medium text-danger" : "text-muted")} role={tooLong ? "alert" : undefined}>
          {check.tokens.toLocaleString("en")} of {check.limit.toLocaleString("en")} tokens{tooLong && ". The text is too long. Shorten it, because nothing is cut for you"}
        </p>
      )}
      <label className="flex items-start gap-2.5"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={value.confirmed} disabled={!value.text.trim()} onChange={(e) => change({ confirmed: e.target.checked })} /><span>I have read this text. It is complete and correct for the judges.</span></label>
      <Dialog open={asking} onOpenChange={setAsking} title="The box already has text" description="Do you want to add the text of the files below it, or replace everything in the box?"
        footer={<><Button onClick={() => setAsking(false)}>Cancel</Button><Button onClick={() => insert(true)}>Replace the text</Button><Button variant="primary" onClick={() => insert(false)}>Add below</Button></>} />
    </div>
  );
}
