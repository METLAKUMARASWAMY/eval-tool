import { CircleCheck, ListOrdered } from "lucide-react";
import { Link } from "react-router";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader, Panel } from "@/components/ui/section";
import { EmptyState, Notice } from "@/components/ui/states";
import { EvaluationPanel } from "@/features/evaluation/evaluation-panel";
import { type JobState, type Queue, useChange, useHackathonData } from "@/features/hackathon/data";
import { JOB_LABEL } from "@/features/projects/labels";
import { api } from "@/lib/api";
import { formatDate, plural } from "@/lib/format";
import { usePage } from "@/routes";

const STATE: Record<JobState, [string, Tone]> = { RUNNING: ["Running", "info"], QUEUED: ["Waiting", "neutral"], FAILED: ["Failed", "danger"], DONE: ["Done", "success"] };

export function QueuePage() {
  const { hackathon } = usePage();
  const queue = useHackathonData<Queue>(hackathon.id, "/queue", { refetchInterval: 3000 });
  const pause = useChange(hackathon.id, (paused: boolean) => api("POST", `/queue/${paused ? "pause" : "resume"}`));
  const retry = useChange(hackathon.id, (job: number) => api("POST", `/queue/jobs/${job}/retry`));
  const error = pause.error ?? retry.error;
  return (
    <Loaded query={queue} label="Loading the queue" page>
      {(data) => (
        <>
          <PageHeader title="Queue" description="Work the server does by itself. This page updates every few seconds."
            action={<Button loading={pause.isPending} onClick={() => pause.mutate(!data.paused)}>{data.paused ? "Resume" : "Pause"} for all hackathons</Button>} />
          <div className="mt-5 grid gap-4">
            {error && <Notice tone="danger" role="alert">{error.message}</Notice>}
            {queue.isError && <Notice tone="warning" role="status">These numbers may be old. {queue.error.message}</Notice>}
            {!data.worker_online && <Notice tone="danger" role="alert">The background worker is not running, so nothing moves on. Ask the person who runs the server to start it.</Notice>}
            {data.paused && <Notice tone="warning" role="status">The queue is paused for all hackathons. Work that is already running still finishes.</Notice>}
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border shadow-sm sm:grid-cols-4">
              {([["Waiting", data.waiting], ["Running", data.running], ["Failed", data.failed], ["Done", data.done]] as const).map(([name, value]) => (
                <div key={name} className="bg-surface px-5 py-3"><dt className="text-muted">{name}</dt><dd className="nums text-xl font-semibold">{value}</dd></div>
              ))}
            </dl>
            <EvaluationPanel queue={data} />
            <Panel title="Before evaluation can start">
              {data.blockers.length === 0 ? <p className="flex items-start gap-2"><CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />Every project is uploaded, packed and checked for copies.</p>
                : <ul className="list-disc space-y-1 pl-5">{data.blockers.map((b) => <li key={b}>{b}</li>)}</ul>}
              {(data.projects.ON_HOLD ?? 0) > 0 && <p className="mt-3 text-muted">{plural(data.projects.ON_HOLD!, "project is", "projects are")} on hold and will not be evaluated until you <Link className="text-primary underline underline-offset-3" to="../plagiarism">decide</Link>. The others do not have to wait.</p>}
            </Panel>
            <Panel title="Jobs" flush>
              {data.jobs.length === 0 ? <EmptyState icon={ListOrdered} title="No jobs yet">A job starts for every uploaded project.</EmptyState> : (
                <ul className="divide-y border-t">
                  {data.jobs.map((job) => {
                    const [label, tone] = STATE[job.state];
                    return (
                      <li key={job.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-5 py-2.5">
                        <div className="min-w-0 flex-1 basis-52">
                          <p className="font-medium break-words">{JOB_LABEL[job.kind]}{job.round === 2 && " again (round 2)"}{job.team_name && <>: <Link className="text-primary underline underline-offset-3" to={`../projects/${job.submission_id}`}>{job.team_name}</Link></>}</p>
                          {job.error && (job.state === "FAILED" || (job.state === "QUEUED" && job.attempts > 0)
                            ? <p className="text-[13px] text-danger">{job.error}{job.state === "QUEUED" && " It will be tried again."}</p>
                            : job.state === "QUEUED" && <p className="text-[13px] text-muted">{job.error}</p>)}
                        </div>
                        <span className="nums text-[13px] text-muted">{formatDate(job.finished_at ?? job.started_at ?? job.created_at)}</span>
                        <Badge tone={tone}>{label}</Badge>
                        {job.state === "FAILED" && <Button size="sm" loading={retry.isPending && retry.variables === job.id} onClick={() => retry.mutate(job.id)}>Try again</Button>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>
        </>
      )}
    </Loaded>
  );
}
