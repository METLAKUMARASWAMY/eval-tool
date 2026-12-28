import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { Notice } from "@/components/ui/states";
import { type Report, type Reviews, useHackathonData } from "@/features/hackathon/data";
import { ReportView } from "@/features/report/report-view";
import { download } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { usePage } from "@/routes";

const KINDS = [{ value: "full", label: "Full report" }, { value: "team", label: "Team version" }] as const;

/** The full report for Admins and Reviewers. Admins can also open the version for the team. */
export function ReportPage() {
  const { me, hackathon } = usePage();
  const { projectId = "" } = useParams();
  const [query, setQuery] = useSearchParams();
  const team = query.get("for") === "team";
  const version = team ? null : query.get("version");
  const base = `/submissions/${projectId}`;
  const reviews = useHackathonData<Reviews>(hackathon.id, `${base}/reviews`);
  const report = useHackathonData<Report>(hackathon.id, `${base}/${team ? "team-report" : "report"}${version ? `?version=${encodeURIComponent(version)}` : ""}`);
  const save = useMutation({
    mutationFn: (kind: "pdf" | "txt") => download(`/hackathons/${hackathon.id}${base}/${team ? "team-report" : "report"}/${kind}${version ? `?version=${encodeURIComponent(version)}` : ""}`),
  });
  const all = reviews.data?.reviews ?? [];
  const current = all.find((r) => !r.superseded_at);
  // Without a current review, the newest report can still be the one of an automatic score.
  const choices = [...(current ? [] : [{ value: "", label: "Current" }]), ...all.map((r) => ({ value: r === current ? "" : String(r.version), label: `Version ${r.version}, ${formatDate(r.created_at)}${r === current ? "" : ", old"}` }))];
  return (
    <Loaded query={report} label="Loading the report" page>
      {(data) => (
        <>
          <PageHeader title={data.title} action={
            <span className="flex flex-wrap gap-2">
              {(["pdf", "txt"] as const).map((kind) => <Button key={kind} loading={save.isPending && save.variables === kind} disabled={save.isPending} onClick={() => save.mutate(kind)}><Download aria-hidden />Download {kind.toUpperCase()}</Button>)}
            </span>
          } />
          {save.error && <Notice tone="danger" role="alert" className="mt-4">{save.error.message}</Notice>}
          <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
            {me.role === "ADMIN" && <Segmented legend="Written for" value={team ? "team" : "full"} onChange={(next) => setQuery(next === "team" ? { for: "team" } : {})} options={[...KINDS]} />}
            {!team && all.length > 1 && (
              <Field label="Report version" className="w-full sm:w-72">
                {(f) => <Select {...f} value={version ?? ""} onChange={(e) => setQuery(e.target.value ? { version: e.target.value } : {})}>{choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>}
              </Field>
            )}
          </div>
          <div className="mt-4 max-w-5xl"><ReportView report={data} /></div>
          <p className="mt-4"><Link className="text-primary underline underline-offset-3" to={`../projects/${projectId}`}>Back to the project</Link></p>
        </>
      )}
    </Loaded>
  );
}
