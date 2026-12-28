import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Gauge, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader } from "@/components/ui/section";
import { EmptyState } from "@/components/ui/states";
import { type Hackathon, type Page } from "@/features/hackathon/data";
import { CreateForm } from "@/features/home/create-form";
import { api } from "@/lib/api";

const STATE = { DRAFT: "Being prepared", OPEN: "Open for uploads", CLOSED: "Projects ready", PUBLISHED: "" };

/** Sets of past projects with human scores. */
export function CalibrationSetsPage() {
  const [creating, setCreating] = useState(false);
  const list = useQuery({ queryKey: ["hackathons", "calibration"], queryFn: () => api<Page<Hackathon>>("GET", "/hackathons?calibration=true&page_size=100") });
  return (
    <>
      <PageHeader title="Calibration" description="Compare the app with scores that people gave to past projects."
        action={<Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden />New calibration set</Button>} />
      <div className="mt-5 rounded-md border bg-surface shadow-sm">
        <Loaded query={list} label="Loading calibration sets">
          {({ items }) => items.length === 0 ? (
            <EmptyState icon={Gauge} title="No calibration sets yet">You need at least 10 past projects, the rubric they were marked with, and the score people gave to each one.</EmptyState>
          ) : (
            <ul className="divide-y">
              {items.map((h) => (
                <li key={h.id}><Link to={`/h/${h.id}/calibration`} className="flex min-h-12 items-center gap-3 px-5 py-3 hover:bg-subtle"><span className="min-w-0 flex-1 font-medium break-words">{h.name}</span><Badge>{STATE[h.status]}</Badge><ChevronRight className="size-4 shrink-0 text-muted" aria-hidden /></Link></li>
              ))}
            </ul>
          )}
        </Loaded>
      </div>
      <Dialog open={creating} onOpenChange={setCreating} wide title="New calibration set" description="It goes through the same steps and rules as a hackathon. It is never on a leaderboard and never published."><CreateForm calibration /></Dialog>
    </>
  );
}
