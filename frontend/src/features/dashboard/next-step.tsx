import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { type Evaluation, type HackathonStatus, type Queue, type Rubric, type Setup, useHackathonData } from "@/features/hackathon/data";
import { plural } from "@/lib/format";

interface State {
  status: HackathonStatus;
  rubric: boolean;
  queue: Pick<Queue, "paused" | "waiting" | "running" | "failed" | "projects" | "undecided_teams">;
  evaluation: Pick<Evaluation, "started_at" | "paused"> & { plan: Pick<Evaluation["plan"], "projects"> };
}
interface Step { text: string; to: string; label: string }

/** The one thing that an Admin should do now, in the order of the whole process. */
export function nextStep({ status, rubric, queue, evaluation }: State): Step {
  const { ON_HOLD: held = 0, NEEDS_REVIEW: review = 0, EVALUATING: judging = 0, VERIFYING: comparing = 0 } = queue.projects;
  const total = Object.values(queue.projects).reduce((sum, n) => sum + n, 0);
  const busy = queue.waiting + queue.running > 0;
  const go = (to: string, label: string, text: string) => ({ to, label, text });
  const teams = `${plural(queue.undecided_teams, "team")} ${queue.undecided_teams === 1 ? "has" : "have"} several uploads. Choose which one counts.`;

  if (status === "PUBLISHED") return go("projects", "Open Projects", "The results are published. You can now send each team its own report.");
  if (!rubric) return go("rubric", "Open Rubric", "Write the rubric. It tells the judges what to give marks for.");
  if (status === "DRAFT") return go("setup", "Open Setup", "Open the hackathon for uploads.");
  if (queue.failed) return go("queue", "Open Queue", `${plural(queue.failed, "job")} failed. See why, and try again.`);
  if (status === "OPEN") {
    if (!total) return go("upload", "Open Upload", "Upload the ZIP files of the teams.");
    if (queue.undecided_teams) return go("projects", "Open Projects", teams);
    return go("setup", "Open Setup", `${plural(total, "project")} uploaded. When all are here, close submissions.`);
  }
  if (queue.undecided_teams) return go("projects", "Open Projects", teams);
  if (queue.paused || evaluation.paused) return go("queue", "Open Queue", "The work is stopped. See why, and continue.");
  // After a cancel, the judges can still finish a project. When nothing is left, there is nothing to start.
  if (!evaluation.started_at && busy && !judging && !comparing) return go("queue", "Open Queue", "The projects are being compared with each other. You can start the evaluation after that.");
  if (!evaluation.started_at && !busy && evaluation.plan.projects) return go("queue", "Open Queue", "Start the evaluation. You see the cost first.");
  if (busy) return go("queue", "Open Queue", "The judges are working. There is nothing to do until they finish.");
  if (held) return go("plagiarism", "Open Plagiarism", `${plural(held, "project")} ${held === 1 ? "is" : "are"} on hold as a possible copy. Decide about each team.`);
  if (review) return go("reviews", "Open Review queue", `${plural(review, "project")} ${review === 1 ? "needs" : "need"} a review by a person.`);
  return go("publish", "Open Publish", "Every project has an outcome. Check the results, then publish them.");
}

/** Shows nothing until everything is known, so that the page never gives wrong advice. */
export function NextStep({ id }: { id: string }) {
  const setup = useHackathonData<Setup>(id, "/setup", { refetchInterval: 5000 }).data;
  const rubrics = useHackathonData<Rubric[]>(id, "/rubrics").data;
  const queue = useHackathonData<Queue>(id, "/queue", { refetchInterval: 5000 }).data;
  const evaluation = useHackathonData<Evaluation>(id, "/evaluation", { refetchInterval: 5000 }).data;
  if (!setup || !rubrics || !queue || !evaluation) return null;
  const step = nextStep({ status: setup.status, rubric: rubrics.some((r) => r.status === "ACTIVE"), queue, evaluation });
  return (
    <section aria-label="Next step" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-md border bg-surface px-5 py-4 shadow-sm">
      <p className="min-w-0"><span className="font-semibold">Next step</span><span className="block">{step.text}</span></p>
      <Button asChild><Link to={`../${step.to}`}>{step.label}<ArrowRight aria-hidden /></Link></Button>
    </section>
  );
}
