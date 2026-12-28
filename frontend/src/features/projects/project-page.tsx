import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { CodeLines } from "@/components/ui/code-lines";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader, Panel } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import { type ProjectDetail, useChange, useHackathonData } from "@/features/hackathon/data";
import { ResultPanel } from "@/features/evaluation/result-panel";
import { DecisionList } from "@/features/plagiarism/decision-form";
import { REMOVED_LABEL, flagText } from "@/features/projects/labels";
import { Notes, ProjectStatus } from "@/features/projects/projects-page";
import { api } from "@/lib/api";
import { formatDate, formatSize, plural } from "@/lib/format";
import { formatMark } from "@/lib/marks";
import { usePage } from "@/routes";

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid gap-x-4 py-1.5 sm:grid-cols-[9rem_minmax(0,1fr)]"><dt className="text-muted">{name}</dt><dd className="break-words">{children}</dd></div>
);

function Versions({ data, canChoose }: { data: ProjectDetail; canChoose: boolean }) {
  const { hackathon } = usePage();
  const keep = useChange(hackathon.id, (id: string) => api("POST", `/hackathons/${hackathon.id}/submissions/${id}/keep`));
  const undecided = data.is_kept === null;
  return (
    <Panel title="Uploads by this team" flush description={undecided ? "Choose which one to keep. The others are not evaluated." : undefined}>
      {keep.error && <Notice tone="danger" role="alert" className="mx-5 mb-3">{keep.error.message}</Notice>}
      <ul className="divide-y border-t">
        {data.versions.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
            <div className="min-w-0 flex-1 basis-56">
              <p className="font-medium">{v.id === data.id ? `Version ${v.version} (shown here)` : <Link className="text-primary underline underline-offset-3" to={`../projects/${v.id}`}>Version {v.version}</Link>}</p>
              <p className="text-[13px] break-all text-muted">{v.file_name}, {formatSize(v.size_bytes)}, {formatDate(v.uploaded_at)}</p>
            </div>
            <ProjectStatus project={v} />
            {v.is_kept ? <span className="font-medium text-success">Kept</span>
              : canChoose && <Button size="sm" variant={undecided ? "primary" : "secondary"} loading={keep.isPending && keep.variables === v.id} onClick={() => keep.mutate(v.id)}>Keep version {v.version}</Button>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function PackedText({ path }: { path: string }) {
  const text = useQuery({ queryKey: ["packed", path], queryFn: () => api<string>("GET", path, undefined, "text"), staleTime: Infinity });
  const lines = useMemo(() => text.data?.split("\n"), [text.data]);
  return <Loaded query={text} label="Loading the packed project">{() => <CodeLines lines={lines!} label="Packed project" className="border-t" />}</Loaded>;
}

export function ProjectPage() {
  const { me, hackathon } = usePage();
  const { projectId = "" } = useParams();
  const [showText, setShowText] = useState(false);
  const path = `/submissions/${projectId}`;
  const project = useHackathonData<ProjectDetail>(hackathon.id, path, { refetchInterval: 5000 });
  return (
    <Loaded query={project} label="Loading the project" page>
      {(data) => {
        const { details } = data;
        const isAdmin = me.role === "ADMIN";
        const canReview = hackathon.status === "CLOSED" && data.is_kept;
        return (
          <>
            <PageHeader title={data.team_name} description={<span className="flex flex-wrap items-center gap-2"><ProjectStatus project={data} />{data.score !== null && <span>Final score <strong className="nums font-semibold text-text">{formatMark(data.score)}</strong></span>}<Notes project={data} /></span>}
              action={<span className="flex flex-wrap gap-2">
                {data.score !== null && <Button asChild><Link to="report">Open report</Link></Button>}
                {canReview && data.status === "NEEDS_REVIEW" && <Button asChild variant="primary"><Link to={`../reviews/${data.id}`}>Review this project</Link></Button>}
                {canReview && data.status === "MANUALLY_FINALISED" && <Button asChild><Link to={`../reviews/${data.id}`}>Change the review</Link></Button>}
              </span>} />
            <div className="mt-5 grid gap-4">
              {data.files_deleted_at && <Notice>The ZIP file and the code were deleted on {formatDate(data.files_deleted_at)}, 90 days after publishing. The score, the reasons, short quotes and the report stay.</Notice>}
              {data.problem && <Notice tone="danger">{data.problem}</Notice>}
              {data.job_state === "FAILED" && <Notice tone="danger">{data.job_error} {isAdmin && <Link className="text-primary underline underline-offset-3" to="../queue">Try again on the Queue page.</Link>}</Notice>}
              {data.status === "ON_HOLD" && <Notice tone="warning">This project is very similar to another one, so it is not evaluated. {isAdmin ? <Link className="text-primary underline underline-offset-3" to="../plagiarism">Compare and decide</Link> : "An Admin has to decide."}</Notice>}
              {data.flags.filter((f) => f !== "UNSUPPORTED_SUBMISSION").map((f) => <Notice key={f} tone="warning">{flagText(f)}</Notice>)}
              {(data.versions.length > 1) && <Versions data={data} canChoose={isAdmin && hackathon.status !== "PUBLISHED"} />}
              {data.decisions.length > 0 && <Panel title="Decisions"><DecisionList decisions={data.decisions} /></Panel>}
              {data.is_kept && (details || data.score != null) && <ResultPanel project={data} />}
              <div className="grid items-start gap-4 lg:grid-cols-2">
                <Panel title="Upload">
                  <dl>
                    <Fact name="File">{data.file_name}</Fact>
                    <Fact name="Size">{formatSize(data.size_bytes)}</Fact>
                    <Fact name="Uploaded">{formatDate(data.uploaded_at)}</Fact>
                    {data.tokens !== null && <Fact name="Length for judges"><span className="nums">{data.tokens.toLocaleString("en")} of {data.token_limit.toLocaleString("en")} tokens</span></Fact>}
                    {details && <Fact name="Technology">{details.summary.stack.join(", ") || "Not detected"}</Fact>}
                    {details && <Fact name="Starts at">{details.summary.entry_points.join(", ") || "Not found"}</Fact>}
                    <Fact name="Fingerprint"><code className="font-mono text-xs break-all">{data.zip_sha256}</code></Fact>
                  </dl>
                </Panel>
                {details && (
                  <Panel title="Found while packing">
                    {details.removed_total + details.secrets.length + details.injection.length === 0 && <p className="text-muted">Nothing was hidden or left out.</p>}
                    <div className="grid gap-3">
                      {details.secrets.length > 0 && <Found title={`${plural(details.secrets.length, "possible secret")} hidden`} rows={details.secrets.map((s) => [`${s.path}, line ${s.line}`, s.type.replaceAll("_", " ")])} />}
                      {details.injection.length > 0 && <Found title="Text that may try to influence the judges" rows={details.injection.map((i) => [`${i.path}, line ${i.line}`, "Still included, but a person checks the result"])} />}
                      {details.removed_total > 0 && <Found title={`${plural(details.removed_total, "file")} left out`} rows={details.removed.map((r) => [r.path, REMOVED_LABEL[r.reason] ?? r.reason])} />}
                    </div>
                  </Panel>
                )}
              </div>
              {details && (
                <Panel title="Packed project" description="Exactly the text the judges get." flush action={<Button size="sm" aria-expanded={showText} onClick={() => setShowText(!showText)}>{showText ? "Hide" : "Show"} packed project</Button>}>
                  {showText ? <PackedText path={`/hackathons/${hackathon.id}${path}/packed`} /> : <div className="pb-2" />}
                </Panel>
              )}
            </div>
          </>
        );
      }}
    </Loaded>
  );
}

function Found({ title, rows }: { title: string; rows: string[][] }) {
  return (
    <details className="rounded-md border">
      <summary className="cursor-pointer px-3 py-2 font-medium">{title}</summary>
      <ul className="max-h-72 divide-y overflow-y-auto border-t text-[13px]">
        {rows.map(([where, what], index) => <li key={index} className="grid gap-x-4 px-3 py-1.5 sm:grid-cols-2"><code className="font-mono text-xs leading-5 break-all">{where}</code><span className="text-muted">{what}</span></li>)}
      </ul>
    </details>
  );
}
