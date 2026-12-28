import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader, Panel } from "@/components/ui/section";
import { Notice } from "@/components/ui/states";
import { type PublishState, useChange, useHackathonData } from "@/features/hackathon/data";
import { api } from "@/lib/api";
import { formatDate, plural } from "@/lib/format";
import { usePage } from "@/routes";

/** The server decides what is missing. A link helps to get there. */
const WHERE: [RegExp, string, string][] = [
  [/not closed/, "setup", "Open Setup"],
  [/several uploads/, "projects", "Open Projects"],
  [/on hold/, "plagiarism", "Open Plagiarism"],
  [/a review by a person/, "reviews", "Open Review queue"],
  [/not finished/, "queue", "Open Queue"],
];

export function PublishPage() {
  const { hackathon } = usePage();
  const [asking, setAsking] = useState(false);
  const state = useHackathonData<PublishState>(hackathon.id, "/publish", { refetchInterval: 5000 });
  const publish = useChange(hackathon.id, (projects: number) => api("POST", `/hackathons/${hackathon.id}/publish`, { projects }), () => setAsking(false));
  return (
    <>
      <PageHeader title="Publish" description="After publishing, no result can change, and Viewers see the final scores." />
      <div className="mt-5 max-w-3xl">
        <Loaded query={state} label="Loading the state">
          {({ published_at, keep_files_days: days, files_deleted_at: deleted, blockers, projects, disqualified }) => published_at ? (
            <Panel title="Published">
              <p>The results of {plural(projects, "project")} were published on {formatDate(published_at)}. Nothing in this hackathon can change any more.</p>
              <p className="mt-2">You can send each team its own version of the report. Open a project on <Link className="text-primary underline underline-offset-3" to="../projects">Projects</Link>, then its report, and choose Team version.</p>
              <p className="mt-2">{deleted ? `The ZIP files and the code of the projects were deleted on ${formatDate(deleted)}.` : `The ZIP files and the code of the projects are deleted ${days} days after publishing, on ${formatDate(new Date(new Date(published_at).getTime() + days * 86_400_000).toISOString())}.`} Scores, reasons, short quotes and reports stay.</p>
            </Panel>
          ) : (
            <Panel title={blockers.length ? "Not ready yet" : "Ready to publish"}>
              {blockers.length > 0 ? (
                <ul className="divide-y rounded-md border">
                  {blockers.map((text) => {
                    const place = WHERE.find(([words]) => words.test(text));
                    return (
                      <li key={text} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
                        <span>{text}</span>
                        {place && <Link className="text-primary underline underline-offset-3" to={`../${place[1]}`}>{place[2]}</Link>}
                      </li>
                    );
                  })}
                </ul>
              ) : <Notice tone="success">{plural(projects, "project")} {projects === 1 ? "has" : "have"} a final score.{disqualified > 0 && ` ${plural(disqualified, "disqualified project")} ${disqualified === 1 ? "is" : "are"} left out.`}</Notice>}
              <Button variant="primary" className="mt-4" disabled={blockers.length > 0} onClick={() => setAsking(true)}>Publish results</Button>
              <ConfirmDialog open={asking} onClose={() => { setAsking(false); publish.reset(); }} title={`Publish the results of ${plural(projects, "project")}?`} confirm="Publish results" danger busy={publish.isPending} error={publish.error} onConfirm={() => publish.mutate(projects)}>
                This cannot be undone. Marks, reviews, uploads and the rubric can no longer change. The ZIP files and the code of the projects are deleted {days} days later. Scores, reasons, short quotes and reports stay.
              </ConfirmDialog>
            </Panel>
          )}
        </Loaded>
      </div>
    </>
  );
}
