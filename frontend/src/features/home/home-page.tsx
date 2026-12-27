import { useQuery } from "@tanstack/react-query";
import { FolderOpen } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/section";
import { EmptyState, ErrorState, LoadingRows } from "@/components/ui/states";
import { AppShell } from "@/layout/app-shell";
import { ApiError, api } from "@/lib/api";
import { type Me, useLogout } from "@/lib/session";

interface Hackathon { id: string; name: string; status: "DRAFT" | "OPEN" | "CLOSED" | "PUBLISHED" }
const STATUS = { DRAFT: "Draft", OPEN: "Open for uploads", CLOSED: "Submissions closed", PUBLISHED: "Published" };

/** First page after sign-in. Phase 2 adds creating and opening hackathons. */
export function HomePage({ me }: { me: Me }) {
  const logout = useLogout();
  const list = useQuery({
    queryKey: ["hackathons"],
    queryFn: () => api<{ items: Hackathon[] }>("GET", "/hackathons?page_size=100"),
  });
  return (
    <AppShell user={me} onSignOut={() => logout.mutate()} crumbs={[]}>
      <PageHeader title="Hackathons" description="Hackathons you have access to." />
      <div className="mt-5 rounded-md border bg-surface shadow-sm">
        {list.isPending ? <LoadingRows label="Loading hackathons" />
          : list.isError ? (
            <ErrorState message={list.error.message} reference={list.error instanceof ApiError ? list.error.requestId : undefined} onRetry={() => list.refetch()} />
          ) : list.data.items.length === 0 ? (
            <EmptyState icon={FolderOpen} title="No hackathons yet">
              {me.role === "ADMIN" ? "Hackathons you set up will be listed here." : "Ask an Admin to add you to a hackathon."}
            </EmptyState>
          ) : (
            <ul className="divide-y">
              {list.data.items.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                  <span className="min-w-0 font-medium break-words">{h.name}</span><Badge>{STATUS[h.status]}</Badge>
                </li>
              ))}
            </ul>
          )}
      </div>
    </AppShell>
  );
}
