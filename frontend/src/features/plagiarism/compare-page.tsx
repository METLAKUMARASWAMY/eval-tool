import { useState } from "react";
import { useParams } from "react-router";
import { CodeLines } from "@/components/ui/code-lines";
import { Field, Select } from "@/components/ui/field";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader } from "@/components/ui/section";
import { EmptyState, Notice } from "@/components/ui/states";
import { type Match, type MatchCode, type Plagiarism, type SimilarPair, useHackathonData } from "@/features/hackathon/data";
import { DecisionForm } from "@/features/plagiarism/decision-form";
import { matchLabel, similarLabel } from "@/features/plagiarism/plagiarism-page";
import { formatDate, plural } from "@/lib/format";
import { usePage } from "@/routes";

function Code({ match }: { match: Match | SimilarPair }) {
  const { hackathon } = usePage();
  const [chosen, setChosen] = useState(0);
  const code = useHackathonData<MatchCode>(hackathon.id, `/plagiarism/${match.id}/code?region=${chosen}`);
  return (
    <Loaded query={code} label="Loading the matching code">
      {(data) => {
        if (data.files_deleted_at) return <p className="p-5 text-muted">The code was deleted on {formatDate(data.files_deleted_at)}, 90 days after publishing.</p>;
        const region = data.regions[chosen];
        if (!region) return <p className="p-5 text-muted">There is no matching code to show.</p>;
        return (
          <>
            <Field label="Matching files" className="px-5 py-4">
              {(f) => <Select {...f} value={chosen} onChange={(e) => setChosen(Number(e.target.value))}>{data.regions.map((r, i) => <option key={i} value={i}>{r.file_a === r.file_b ? r.file_a : `${r.file_a} and ${r.file_b}`}</option>)}</Select>}
            </Field>
            <div className="grid divide-y border-t lg:grid-cols-2 lg:divide-x lg:divide-y-0">
              {([[match.a, region.file_a, data.code_a, region.lines_a], [match.b, region.file_b, data.code_b, region.lines_b]] as const).map(([side, file, lines, marked]) => (
                <div key={side.id} className="min-w-0">
                  <div className="border-b px-5 py-2.5"><p className="font-medium break-words">{side.team_name}</p><p className="font-mono text-xs break-all text-muted">{file}</p></div>
                  <CodeLines lines={lines} marked={marked} label={`${file} by ${side.team_name}`} className="max-h-[60dvh]" />
                </div>
              ))}
            </div>
          </>
        );
      }}
    </Loaded>
  );
}

export function ComparePage() {
  const { hackathon } = usePage();
  const { matchId } = useParams();
  const query = useHackathonData<Plagiarism>(hackathon.id, "/plagiarism");
  return (
    <Loaded query={query} label="Loading the match" page>
      {({ matches, similar }) => {
        const match = matches.find((m) => m.id === matchId);
        const pair = similar.find((p) => p.id === matchId);
        if (pair) {
          return (
            <>
              <PageHeader title={`${pair.a.team_name} and ${pair.b.team_name}`} description={`${similarLabel(pair)}. Marked lines match, even when names, comments or spacing were changed.`} />
              <Notice className="mt-4">This pair is below the limit. It is shown for information only, so there is nothing to decide and both projects are evaluated as usual.</Notice>
              <section aria-label="Matching code" className="mt-5 rounded-md border bg-surface shadow-sm"><Code match={pair} /></section>
            </>
          );
        }
        if (!match) return <EmptyState title="Not found">This match does not exist in this hackathon.</EmptyState>;
        const sides = [match.a, match.b];
        return (
          <>
            <PageHeader title={`${match.a.team_name} and ${match.b.team_name}`} description={`${matchLabel(match)}. Marked lines match, even when names, comments or spacing were changed.`} />
            <section aria-label="Matching code" className="mt-5 rounded-md border bg-surface shadow-sm"><Code match={match} /></section>
            <p className="mt-5 mb-3 text-muted">
              Decide about each team separately. {sides.map((s) => `${s.team_name} was uploaded ${formatDate(s.uploaded_at)}`).join(", ")}. The upload time does not show who wrote the code first.
            </p>
            <div className="grid items-start gap-4 lg:grid-cols-2">{sides.map((side) => <DecisionForm key={side.id} hackathonId={hackathon.id} side={side} />)}</div>
            <p className="mt-3 text-[13px] text-muted">{plural(sides.filter((s) => s.status === "ON_HOLD").length, "team")} still on hold in this match.</p>
          </>
        );
      }}
    </Loaded>
  );
}
