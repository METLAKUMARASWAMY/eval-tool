import { useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { FieldError, Input } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import type { FullProject } from "@/features/hackathon/data";
import { type Item, MAX_MB, problemWith, sameTeam, teamFromFile } from "@/features/projects/upload-list";
import { ZipPicker } from "@/features/projects/zip-picker";
import { uploadFile } from "@/lib/api";
import { formatSize, plural } from "@/lib/format";
import { usePage } from "@/routes";

let nextKey = 0;

export function UploadPage() {
  const { hackathon } = usePage();
  const client = useQueryClient();
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [late, setLate] = useState(false);
  const leaving = useRef(false);
  const closed = hackathon.status === "CLOSED";
  const change = (key: number, part: Partial<Item>) => setItems((all) => all.map((i) => (i.key === key ? { ...i, ...part } : i)));

  useEffect(() => {
    leaving.current = false;
    return () => { leaving.current = true; };
  }, []);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  // One request per file, so a bad file never stops the others.
  const send = async (list: Item[]) => {
    setBusy(true);
    for (const item of list) {
      if (leaving.current) break;
      const problem = problemWith(item);
      if (problem) { change(item.key, { state: "failed", message: problem }); continue; }
      change(item.key, { state: "sending", progress: 0, message: undefined });
      try {
        const made = await uploadFile<FullProject>("POST", `/hackathons/${hackathon.id}/submissions${closed ? "?late=true" : ""}`, item.file,
          { "X-Team-Name": item.team.trim(), "X-File-Name": item.file.name }, (progress) => change(item.key, { progress }));
        change(item.key, { state: "done", projectId: made.id, message: made.is_kept === null ? "Uploaded. This team has several uploads, so choose which one to keep." : "Uploaded" });
      } catch (error) {
        change(item.key, { state: "failed", message: (error as Error).message });
      }
    }
    setBusy(false);
    void client.invalidateQueries({ queryKey: ["h", hackathon.id] });
  };

  const count = (state: Item["state"]) => items.filter((i) => i.state === state).length;
  const waiting = items.filter((i) => i.state === "waiting");
  const summary = [count("done") && `${count("done")} uploaded`, count("failed") && `${count("failed")} not accepted`, waiting.length && `${waiting.length} waiting`].filter(Boolean).join(", ");

  if (hackathon.status === "DRAFT" || hackathon.status === "PUBLISHED") {
    return (
      <>
        <PageHeader title="Upload projects" />
        <Notice className="mt-5">
          {hackathon.status === "DRAFT" ? <>This hackathon is not open for uploads yet. Open it on the <Link className="text-primary underline underline-offset-3" to="../setup">Setup</Link> page.</> : "The results are published, so no more projects can be added."}
        </Notice>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Upload projects" description="One ZIP for each team. Submitted code is read, but never run." />
      <div className="mt-5 grid gap-4">
        {closed && (
          <Notice tone="warning">
            <p>Submissions are closed. A late project is compared with all others before anything is evaluated.</p>
            <label className="mt-2 flex items-center gap-2 font-medium"><input type="checkbox" className="size-4 accent-primary" checked={late} onChange={(e) => setLate(e.target.checked)} />Accept these as late projects</label>
          </Notice>
        )}
        <ZipPicker multiple label="Choose ZIP files or drop them here" hint={`Up to ${MAX_MB} MB each`}
          onFiles={(files) => setItems((all) => [...all, ...files.map((file) => ({ key: nextKey++, file, team: teamFromFile(file.name), state: "waiting" as const, progress: 0 }))])} />
        {items.length > 0 && (
          <Panel title={plural(items.length, "file")} flush
            action={<div className="flex flex-wrap items-center gap-3"><span role="status" className="text-muted">{summary}</span>
              {count("done") > 0 && !busy && <Button size="sm" onClick={() => setItems((all) => all.filter((i) => i.state !== "done"))}>Clear uploaded</Button>}
              <Button size="sm" variant="primary" loading={busy} disabled={!waiting.length || (closed && !late)} onClick={() => send(waiting)}>Upload {plural(waiting.length, "project")}</Button></div>}>
            <ul className="divide-y border-t">
              {items.map((item) => {
                const problem = item.state === "waiting" ? problemWith(item) : undefined;
                const editable = item.state === "waiting" || item.state === "failed";
                return (
                  <li key={item.key} className="grid gap-x-4 gap-y-2 px-5 py-3 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_auto] sm:items-center">
                    <div>
                      <Input aria-label={`Team name for ${item.file.name}`} value={item.team} maxLength={120} disabled={!editable || busy} onChange={(e) => change(item.key, { team: e.target.value })} />
                    </div>
                    <div className="min-w-0 text-[13px]">
                      <p className="break-all text-muted">{item.file.name}, {formatSize(item.file.size)}</p>
                      {item.state === "sending" && <progress aria-label={`Uploading ${item.file.name}`} className="h-2 w-full accent-primary" value={item.progress} />}
                      {item.state === "done" && <p className="flex items-start gap-1.5 text-success"><CircleCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span>{item.message}</span></p>}
                      {item.state === "failed" && <p className="flex items-start gap-1.5 text-danger"><CircleX className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span>Not accepted. {item.message}</span></p>}
                      <FieldError>{problem}</FieldError>
                      {item.state === "waiting" && !problem && sameTeam(items, item) && <p className="text-warning">Same team as another file here. You will choose which one to keep.</p>}
                    </div>
                    <div className="flex gap-1.5 justify-self-start sm:justify-self-end">
                      {item.state === "done" && <Button asChild size="sm"><Link to={`../projects/${item.projectId}`}>Open</Link></Button>}
                      {item.state === "failed" && !busy && <Button size="sm" disabled={closed && !late} onClick={() => send([item])}>Try again</Button>}
                      {editable && !busy && <Button size="icon" variant="ghost" aria-label={`Remove ${item.file.name} from the list`} onClick={() => setItems((all) => all.filter((i) => i.key !== item.key))}><Trash2 aria-hidden /></Button>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}
      </div>
    </>
  );
}
