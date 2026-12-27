import { Copy } from "lucide-react";
import { Link } from "react-router";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader, Panel } from "@/components/ui/section";
import { EmptyState } from "@/components/ui/states";
import { type Match, type Plagiarism, useHackathonData } from "@/features/hackathon/data";
import { formatDate, plural } from "@/lib/format";
import { usePage } from "@/routes";

export const matchLabel = (match: Match) => (match.reason === "DUPLICATE" ? "Same files" : similarLabel(match));

export const similarLabel = (pair: { similarity: number }) => `${pair.similarity.toFixed(1)}% similar`;

export function PlagiarismPage() {
  const { hackathon } = usePage();
  const query = useHackathonData<Plagiarism>(hackathon.id, "/plagiarism", { refetchInterval: 5000 });
  return (
    <>
      <PageHeader title="Plagiarism" description="Matching projects are on hold. They are not evaluated until you decide about each team." />
      <div className="mt-5">
        <Loaded query={query} label="Loading matches">
          {({ last_check, matches, similar, similar_from }) => (
            <div className="grid gap-3">
              {last_check && <p className="text-muted">Last check {formatDate(last_check.finished_at)}: {plural(last_check.projects, "project")}, {plural(last_check.pairs, "pair")} compared, limit {last_check.threshold}%.</p>}
              <div className="rounded-md border bg-surface shadow-sm">
                {matches.length === 0 ? (
                  <EmptyState icon={Copy} title={last_check ? "No matching projects" : "Not checked yet"}>
                    {last_check ? "No two projects reach the similarity limit." : "Projects are compared after you close submissions and every upload is ready."}
                  </EmptyState>
                ) : (
                  <ul className="divide-y">
                    {matches.map((m) => {
                      const open = m.a.status === "ON_HOLD" || m.b.status === "ON_HOLD";
                      return (
                        <li key={m.id} className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center">
                          <ul className="grid gap-1.5">
                            {[m.a, m.b].map((side) => <li key={side.id} className="flex flex-wrap items-center gap-2"><span className="font-medium break-words">{side.team_name}</span><StatusBadge status={side.status} />{side.is_kept !== true && <Badge>Not the kept version</Badge>}</li>)}
                          </ul>
                          <span className="nums font-medium">{matchLabel(m)}</span>
                          <Button asChild variant={open ? "primary" : "secondary"} size="sm" className="justify-self-start"><Link to={m.id} aria-label={`${open ? "Compare and decide" : "Compare"}: ${m.a.team_name} and ${m.b.team_name}`}>{open ? "Compare and decide" : "Compare"}</Link></Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              {last_check && similar.length > 0 && (
                <Panel className="mt-3" flush title="Similar, worth a look" description={`Pairs from ${similar_from}% up to the limit of ${last_check.threshold}%. For information only. They are not on hold, and the judges evaluate them as usual.`}>
                  <ul className="divide-y border-t">
                    {similar.map((p) => (
                      <li key={p.id} className="grid gap-x-3 gap-y-2 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center">
                        <span className="font-medium break-words">{p.a.team_name} and {p.b.team_name}</span>
                        <span className="nums font-medium">{similarLabel(p)}</span>
                        <Button asChild size="sm" className="justify-self-start"><Link to={p.id} aria-label={`Compare: ${p.a.team_name} and ${p.b.team_name}`}>Compare</Link></Button>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </div>
          )}
        </Loaded>
      </div>
    </>
  );
}
