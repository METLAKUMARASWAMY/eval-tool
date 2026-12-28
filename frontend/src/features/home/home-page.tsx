import { ChevronRight, FolderOpen, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Loaded } from "@/components/ui/loaded";
import { PageHeader } from "@/components/ui/section";
import { EmptyState } from "@/components/ui/states";
import { CreateForm } from "@/features/home/create-form";
import { HACKATHON_STATUS, useHackathons } from "@/features/hackathon/data";
import type { Me } from "@/lib/session";

/** First page after sign-in. */
export function HomePage({ me }: { me: Me }) {
  const list = useHackathons();
  const [creating, setCreating] = useState(false);
  const isAdmin = me.role === "ADMIN";
  const create = isAdmin && <Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden />New hackathon</Button>;
  return (
    <>
      <PageHeader title="Hackathons" description="Hackathons you have access to." action={create} />
      <div className="mt-5 rounded-md border bg-surface shadow-sm">
        <Loaded query={list} label="Loading hackathons">
          {({ items }) => items.length === 0 ? (
            <EmptyState icon={FolderOpen} title="No hackathons yet">
              {isAdmin ? "Create the first one to set its rubric and upload projects." : "Ask an Admin to add you to a hackathon."}
            </EmptyState>
          ) : (
            <ul className="divide-y">
              {items.map((h) => (
                <li key={h.id}>
                  <Link to={`/h/${h.id}`} className="flex min-h-12 items-center gap-3 px-5 py-3 hover:bg-subtle">
                    <span className="min-w-0 flex-1 font-medium break-words">{h.name}</span>
                    <Badge>{HACKATHON_STATUS[h.status]}</Badge>
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Loaded>
      </div>
      <Dialog open={creating} onOpenChange={setCreating} title="New hackathon" wide><CreateForm /></Dialog>
    </>
  );
}
