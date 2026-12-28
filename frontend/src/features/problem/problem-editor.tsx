import { useQuery } from "@tanstack/react-query";
import { FileText, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError, Textarea } from "@/components/ui/field";
import { Segmented } from "@/components/ui/segmented";
import { Notice } from "@/components/ui/states";
import { personalData } from "@/features/problem/blocks";
import { DocumentChoice, FileList, type Item } from "@/features/problem/file-list";
import { ProblemPreview } from "@/features/problem/problem-preview";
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
export function ProblemEditor({ value, onChange, check, saved = [], error, rows: rowsHigh = 10 }: Props) {
  const id = useId();
  const [items, setItems] = useState<Item[]>([]);
  const [order, setOrder] = useState<string[]>([]);
  const [off, setOff] = useState(new Set<string>());
  const [rows, setRows] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<"preview" | "edit">(value.text.trim() ? "preview" : "edit");
  /** The text this form wrote by itself. As long as the box still has it, nobody has edited it. */
  const [written, setWritten] = useState<string | null>(null);
  /** The text of the files that is already used, or that the Admin does not want. */
  const [settled, setSettled] = useState("");
  const [message, setMessage] = useState("");
  const latest = useRef(value);
  latest.current = value;
  // Two changes can come in the same moment, so the second one must already see the first.
  const change = (part: Partial<ProblemValue>) => { latest.current = { ...latest.current, ...part }; onChange(latest.current); };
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
  const generated = chosen.length ? compose(chosen, rows) : "";
  const busy = items.some((i) => i.state === "sending" || i.state === "reading");
  const untouched = !value.text.trim() || value.text === written;
  const fresh = chosen.filter((p) => !value.files.includes(p.id));
  // Asked only when everything is read, so the question comes once and not for each file.
  const asking = !busy && !untouched && Boolean(generated) && generated !== settled && generated !== value.text;

  const replaceAll = () => {
    const first = written === null || !value.text.trim();
    change({ text: generated, files: chosen.map((p) => p.id), confirmed: false });
    setWritten(generated);
    setSettled(generated);
    setMessage(generated ? `Text added from ${plural(chosen.length, "file")}. Please check it.` : "No file is chosen, so its text was taken out of the box.");
    if (first && generated) setTab("preview");
  };
  const addBelow = () => {
    change({ text: joinTexts(latest.current.text, compose(fresh, rows)), files: [...latest.current.files, ...fresh.map((p) => p.id)], confirmed: false });
    setWritten(null);
    setSettled(generated);
    setMessage(`Text added from ${plural(fresh.length, "file")}. Please check it.`);
    setTab("preview");
  };
  // The box follows the files by itself, but only while nobody has typed in it.
  useEffect(() => {
    if (busy || generated === settled) return;
    if (untouched && (generated || written !== null)) replaceAll();
    else if (!generated) setSettled("");
  });
  useEffect(() => {
    if (Boolean(latest.current.reading) !== busy) change({ reading: busy });
  });

  const remove = (item: Item) => {
    const ids = [item.id, ...(item.data?.parts.map((p) => p.id) ?? [])];
    setItems((all) => all.filter((i) => i.key !== item.key));
    // Taking a file away is no reason to ask about the others.
    if (!untouched) setSettled(compose(chosen.filter((p) => !ids.includes(p.id)), rows));
    if (latest.current.files.some((f) => ids.includes(f)) || latest.current.starterFrom === item.id) {
      change({ files: latest.current.files.filter((f) => !ids.includes(f)), ...(latest.current.starterFrom === item.id && { starterFrom: null }) });
      if (!untouched) setMessage("The file is removed. Text that is already in the box stays there until you delete it.");
    }
    // If this fails, the server deletes unused files after a day.
    if (item.id) void api("DELETE", `/problem-files/${item.id}`).catch(() => undefined);
  };
  const kept = saved.filter((f) => value.files.includes(f.id));
  const shownError = busy ? undefined : error;
  const { emails, phones } = useMemo(() => personalData(value.text), [value.text]);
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
          <DocumentChoice parts={parts} off={off} rows={rows} onRows={(id, n) => setRows((old) => ({ ...old, [id]: n }))} onToggle={(id) => setOff((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; })}
            onMove={(index, by) => setOrder(() => { const ids = parts.map((p) => p.id); [ids[index], ids[index + by]] = [ids[index + by]!, ids[index]!]; return ids; })} />
      )}
      {asking ? (
        <Notice tone="warning" role="alert">
          <p className="font-medium">The box already has your own text.</p>
          <p>Do you want to add the text of the files below it, or replace everything in the box?</p>
          <span className="mt-2 flex flex-wrap gap-2">
            {fresh.length > 0 && <Button size="sm" variant="primary" onClick={addBelow}>Add below</Button>}
            <Button size="sm" onClick={replaceAll}>Replace the text</Button>
            <Button size="sm" variant="ghost" onClick={() => setSettled(generated)}>Keep my text</Button>
          </span>
        </Notice>
      ) : message && <Notice role="status">{message}</Notice>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <p className="font-medium">Problem statement</p>
          <Segmented legend="How to show the problem statement" hideLegend value={tab} onChange={setTab} options={[{ value: "preview", label: "Preview" }, { value: "edit", label: "Edit text" }]} />
        </div>
        {tab === "edit" ? (
          <Textarea id={`${id}-text`} aria-label="Problem statement" rows={rowsHigh} className="font-[inherit]" aria-invalid={shownError ? true : undefined} aria-describedby={`${id}-hint${shownError ? ` ${id}-error` : ""}`} value={value.text} onChange={(e) => change({ text: e.target.value, confirmed: false })} />
        ) : (
          <div role="group" aria-label="Preview" tabIndex={0} className={cn("max-h-120 overflow-y-auto rounded-md border bg-surface px-4 py-3", shownError && "border-danger")}><ProblemPreview text={value.text} level={3} /></div>
        )}
        <p id={`${id}-hint`} className="text-[13px] text-muted">{tab === "edit" ? "This is exactly what both judges get with every project. They never get the files." : "The same text, easier to read. “Edit text” shows exactly what the judges get."}</p>
        <FieldError id={`${id}-error`}>{shownError}</FieldError>
      </div>
      {emails.length + phones.length > 0 && (
        <Notice tone="warning">
          <p className="font-medium">This text seems to contain {[emails.length && plural(emails.length, "email address", "email addresses"), phones.length && plural(phones.length, "phone number")].filter(Boolean).join(" and ")}.</p>
          <p className="wrap-anywhere">It will be sent to the LLMs. Take out what the judges do not need: {[...emails, ...phones].slice(0, 5).join(", ")}{emails.length + phones.length > 5 && " and more"}.</p>
        </Notice>
      )}
      {check && (
        <p className={cn("nums -mt-2 text-[13px]", tooLong ? "font-medium text-danger" : "text-muted")} role={tooLong ? "alert" : undefined}>
          {check.tokens.toLocaleString("en")} of {check.limit.toLocaleString("en")} tokens{tooLong && ". The text is too long. Shorten it, because nothing is cut for you"}
        </p>
      )}
      <label className="flex items-start gap-2.5"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={value.confirmed} disabled={!value.text.trim()} onChange={(e) => change({ confirmed: e.target.checked })} /><span>I have read this text. It is complete and correct for the judges.</span></label>
    </div>
  );
}
