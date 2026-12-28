import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader } from "@/components/ui/section";
import { LoadingRows, Notice } from "@/components/ui/states";
import { toRounds } from "@/features/evaluation/convert";
import { type ProjectDetail, type Result, type Review, type Reviews, useChange, useHackathonData } from "@/features/hackathon/data";
import { PackedCode } from "@/features/review/packed-code";
import { ReviewView } from "@/features/review/review-view";
import type { ReviewValues } from "@/features/review/rules";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { formatMark } from "@/lib/marks";
import { usePage } from "@/routes";

interface ReviewState { project: ProjectDetail; result: Result; state: Reviews }

/** Starts with the marks and reasons of the current review. The new review needs its own justification. */
const valuesOf = (review: Review): ReviewValues => ({
  start: review.started_from,
  items: Object.fromEntries(review.items.map((i) => [i.criterion_id, { mark: String(i.mark), reason: i.reason ?? "" }])),
  justification: "",
});

function Form(props: ReviewState) {
  const { hackathon } = usePage();
  const navigate = useNavigate();
  // What the reviewer sees when the page opens stays, also when somebody else saves a review meanwhile.
  // The server then refuses this one and says so.
  const [{ project, result, state }] = useState(props);
  const path = `/hackathons/${hackathon.id}/submissions/${project.id}`;
  const current = state.reviews.find((r) => !r.superseded_at);
  const save = useChange(hackathon.id, (values: ReviewValues) => api<Reviews>("POST", `${path}/reviews`, {
    started_from: values.start,
    rubric_version: state.rubric_version,
    replaces: current?.version ?? 0,
    items: state.criteria.map(({ id }) => ({ criterion_id: id, mark: Number(values.items[id]!.mark), reason: values.items[id]!.reason })),
    justification: values.justification,
  }), () => void navigate(`/h/${hackathon.id}/projects/${project.id}/report`));
  return (
    <ReviewView
      data={{ submissionId: project.id, team: project.team_name, rubricVersion: state.rubric_version!, reasons: state.reasons, criteria: state.criteria.map((c) => ({ id: c.id, name: c.name, description: c.description, max: c.max_marks })), rounds: toRounds(result) }}
      status={project.status}
      previous={current && valuesOf(current)}
      code={(target, onClose) => <PackedCode path={`${path}/packed`} target={target} onClose={onClose} />}
      onSubmit={async (values) => { await save.mutateAsync(values); }}
      submitNote={
        <>
          {result.test_mode && result.rounds.length > 0 && <Notice tone="warning" className="mt-3">Test mode. The marks of the judges are made up.</Notice>}
          {current && <Notice className="mt-3">{current.reviewer} gave a final score of {formatMark(current.final_score)} on {formatDate(current.created_at)}. If you submit, your review replaces it. The old one is kept.</Notice>}
        </>
      }
    />
  );
}

export function ReviewPage() {
  const { hackathon } = usePage();
  const { projectId = "" } = useParams();
  const path = `/submissions/${projectId}`;
  const project = useHackathonData<ProjectDetail>(hackathon.id, path);
  const result = useHackathonData<Result>(hackathon.id, `${path}/evaluation`);
  const state = useHackathonData<Reviews>(hackathon.id, `${path}/reviews`);
  const queries = [project, result, state];
  // Never start a review from numbers that were loaded earlier.
  if (queries.some((q) => q.isFetching && !q.isFetchedAfterMount)) return <LoadingRows label="Loading the review" />;
  return (
    <Loaded query={project} label="Loading the project" page>
      {(p) => (
        <Loaded query={result} label="Loading the evaluation" page>
          {(r) => (
            <Loaded query={state} label="Loading the reviews" page>
              {(s) => s.blocked ? (
                <>
                  <PageHeader title={p.team_name} />
                  <Notice className="mt-4">{s.blocked}</Notice>
                  <Button asChild className="mt-4"><Link to={`../projects/${p.id}`}>Open the project</Link></Button>
                </>
              ) : <Form key={p.id} project={p} result={r} state={s} />}
            </Loaded>
          )}
        </Loaded>
      )}
    </Loaded>
  );
}
