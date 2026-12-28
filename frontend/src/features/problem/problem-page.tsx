import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeLines } from "@/components/ui/code-lines";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader, Panel } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import { useHackathonData } from "@/features/hackathon/data";
import type { OriginalFile, Problem, Starter } from "@/features/problem/types";
import { download } from "@/lib/api";
import { formatDate, formatSize, plural } from "@/lib/format";
import { usePage } from "@/routes";

/** Always plain text. Nothing in it can become a part of this page. */
const PlainText = ({ children }: { children: string }) => <div className="wrap-anywhere whitespace-pre-wrap">{children}</div>;

function Preview({ file }: { file: OriginalFile }) {
  const { hackathon } = usePage();
  const preview = useHackathonData<{ text: string; notes: string[] }>(hackathon.id, `/problem/files/${file.id}`);
  return (
    <Loaded query={preview} label="Loading the preview">
      {(data) => (
        <div className="grid gap-2 border-t bg-subtle px-5 py-3">
          <p className="text-[13px] text-muted">This is the text that was read from the file.{data.notes.map((n) => ` ${n}`)}</p>
          <div className="max-h-96 overflow-y-auto rounded-md border bg-surface px-3 py-2" tabIndex={0} role="region" aria-label={`Text of ${file.name}`}><PlainText>{data.text}</PlainText></div>
        </div>
      )}
    </Loaded>
  );
}

function Files({ files }: { files: OriginalFile[] }) {
  const { hackathon } = usePage();
  const [open, setOpen] = useState<string | null>(null);
  const save = useMutation({ mutationFn: (id: string) => download(`/hackathons/${hackathon.id}/problem/files/${id}/download`) });
  return (
    <Panel title="Original files" flush>
      {save.error && <Notice tone="danger" role="alert" className="mx-5 mb-3">{save.error.message}</Notice>}
      <ul className="divide-y border-t">
        {files.map((f) => (
          <li key={f.id}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-2.5">
              <p className="min-w-0 flex-1 basis-48 break-all"><span className="font-medium">{f.name}</span> <span className="text-[13px] text-muted">{f.kind}, {formatSize(f.size_bytes)}</span></p>
              <Button size="sm" aria-expanded={open === f.id} aria-label={`${open === f.id ? "Hide" : "Preview"} ${f.name}`} onClick={() => setOpen(open === f.id ? null : f.id)}>{open === f.id ? "Hide" : "Preview"}</Button>
              <Button size="sm" loading={save.isPending && save.variables === f.id} aria-label={`Download ${f.name}`} onClick={() => save.mutate(f.id)}><Download aria-hidden />Download</Button>
            </div>
            {open === f.id && <Preview file={f} />}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function StarterCode() {
  const { hackathon } = usePage();
  const starter = useHackathonData<Starter>(hackathon.id, "/starter", { refetchInterval: 5000 });
  const [open, setOpen] = useState(false);
  const save = useMutation({ mutationFn: () => download(`/hackathons/${hackathon.id}/starter/download`) });
  return (
    <Loaded query={starter} label="Loading the starter code">
      {(data) => data.state === "NONE" ? null : (
        <Panel title="Starter code" description="Every team got this code. It is ignored when projects are compared, and the judges never get it. Viewers cannot see it." flush
          action={<span className="flex flex-wrap gap-2">{data.text && <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"} code</Button>}<Button size="sm" loading={save.isPending} onClick={() => save.mutate()} aria-label="Download the starter code"><Download aria-hidden />Download</Button></span>}>
          {save.error && <Notice tone="danger" role="alert" className="mx-5 mb-3">{save.error.message}</Notice>}
          {open && data.text ? <CodeLines lines={data.text.split("\n")} label="Contents of the starter code" className="border-t" />
            : <p className="px-5 pb-4 text-muted">{data.file_name}{data.state === "PROCESSING" && ". It is being read."}{data.state === "FAILED" && `. ${data.problem ?? "It could not be read."}`}</p>}
        </Panel>
      )}
    </Loaded>
  );
}

export function ProblemPage() {
  const { me, hackathon } = usePage();
  const problem = useHackathonData<Problem>(hackathon.id, "/problem");
  const staff = me.role !== "VIEWER";
  return (
    <Loaded query={problem} label="Loading the problem statement">
      {(data) => {
        const old = data.versions?.filter((v) => !v.is_current) ?? [];
        return (
          <>
            <PageHeader title="Problem statement" description={`${hackathon.name}. Version ${data.version}, saved ${formatDate(data.saved_at)}`}
              action={me.role === "ADMIN" && hackathon.status !== "PUBLISHED" && <Button asChild variant="primary"><Link to="../setup#problem">Change</Link></Button>} />
            <div className="mt-5 grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-4">
              <section aria-label="Text of the problem statement" className="rounded-md border bg-surface px-5 py-4 shadow-sm">
                <PlainText>{data.text}</PlainText>
                {staff && <p className="nums mt-4 border-t pt-3 text-[13px] text-muted">Both judges get exactly this text{data.tokens ? `, ${data.tokens.toLocaleString("en")} tokens` : ""}.</p>}
              </section>
              {data.files.length > 0 && <Files files={data.files} />}
              {staff && <StarterCode />}
              {old.length > 0 && (
                <Panel title="Earlier versions" flush>
                  <ul className="divide-y border-t">
                    {old.map((v) => (
                      <li key={v.version} className="px-5 py-3">
                        <p className="flex flex-wrap items-center gap-2"><span className="font-medium">Version {v.version}</span>{v.used && <Badge>Was used by the judges</Badge>}<span className="text-[13px] text-muted">{v.saved_by}, {formatDate(v.saved_at)}{v.files.length > 0 && `, ${plural(v.files.length, "file")}`}</span></p>
                        <details className="mt-1"><summary className="cursor-pointer text-primary">Show text</summary><div className="mt-2 rounded-md bg-subtle px-3 py-2"><PlainText>{v.text}</PlainText></div></details>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </div>
          </>
        );
      }}
    </Loaded>
  );
}
