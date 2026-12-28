import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link } from "react-router";
import { type Status, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/field";
import { api } from "@/lib/api";

interface Group { title?: string; total?: number; items: { key: string; label: string; under?: string; side?: ReactNode; href: string }[] }

/** The button in the top bar and its dialog. Where the results come from is decided outside. */
export function SearchBox({ title, field, text, onText, status, problem, groups }: { title: string; field: string; text: string; onText: (text: string) => void; status: string; problem?: ReactNode; groups: Group[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" className="px-2.5 font-normal text-muted lg:w-44 lg:justify-start" onClick={() => setOpen(true)} aria-label={title}>
        <Search aria-hidden /><span className="hidden lg:inline">Search</span>
      </Button>
      <Dialog open={open} onOpenChange={(next) => { setOpen(next); onText(""); }} title={title}>
        <Input autoFocus type="search" maxLength={120} autoComplete="off" aria-label={field} placeholder="Type a name" value={text} onChange={(e) => onText(e.target.value)} />
        {problem ?? <p role="status" className="mt-3 text-[13px] text-muted">{status}</p>}
        {groups.filter((g) => g.items.length > 0).map((group, index) => (
          <section key={group.title ?? index} aria-label={group.title} className="mt-3">
            {group.title && <h3 className="px-2 text-[13px] font-medium text-muted">{group.title}{group.total && group.total > group.items.length ? `, first ${group.items.length} of ${group.total}` : ""}</h3>}
            <ul className="mt-1">
              {group.items.map((item) => (
                <li key={item.key}>
                  <Link to={item.href} onClick={() => { setOpen(false); onText(""); }} className="flex min-h-10 items-center justify-between gap-4 rounded-sm px-2 py-1 hover:bg-subtle">
                    <span className="min-w-0"><span className="block font-medium break-words">{item.label}</span>{item.under && <span className="block text-[13px] break-words text-muted">{item.under}</span>}</span>
                    {item.side && <span className="shrink-0 text-[13px] text-muted">{item.side}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </Dialog>
    </>
  );
}

interface Found {
  hackathons: { id: string; name: string; is_calibration: boolean }[]; hackathons_total: number;
  teams: { id: string; team_name: string; hackathon_id: string; hackathon_name: string; status: Status }[]; teams_total: number;
}

/** Hackathons and teams that this person may see. The server decides which ones those are. */
export function GlobalSearch({ viewer }: { viewer: boolean }) {
  const [text, setText] = useState("");
  const [asked, setAsked] = useState("");
  const words = text.trim();
  useEffect(() => {
    const wait = setTimeout(() => setAsked(words), words ? 250 : 0);
    return () => clearTimeout(wait);
  }, [words]);
  const found = useQuery({
    queryKey: ["search", asked],
    queryFn: () => api<Found>("GET", `/search?q=${encodeURIComponent(asked)}`),
    enabled: asked !== "",
    placeholderData: keepPreviousData,
  });
  const data = words && asked ? found.data : undefined;
  const waiting = words !== asked || found.isFetching;
  const total = data ? data.hackathons_total + data.teams_total : 0;
  return (
    <SearchBox
      title="Search hackathons and teams"
      field="Name of a hackathon or team"
      text={text}
      onText={setText}
      status={!words ? "Results appear as you type." : waiting || !data ? "Searching." : total ? `${total.toLocaleString("en")} found` : "Nothing has this name, or you do not have access to it."}
      problem={words && found.isError && !waiting ? (
        <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-danger">{found.error.message}<Button size="sm" onClick={() => void found.refetch()}>Try again</Button></div>
      ) : undefined}
      groups={data ? [
        { title: "Hackathons", total: data.hackathons_total, items: data.hackathons.map((h) => ({ key: h.id, label: h.name, under: h.is_calibration ? "Calibration set" : undefined, href: `/h/${h.id}` })) },
        // A Viewer has no page for one project, so the list opens with this team only.
        { title: "Teams", total: data.teams_total, items: data.teams.map((t) => ({ key: t.id, label: t.team_name, under: t.hackathon_name, side: <StatusBadge status={t.status} />, href: viewer ? `/h/${t.hackathon_id}/projects?search=${encodeURIComponent(t.team_name)}` : `/h/${t.hackathon_id}/projects/${t.id}` })) },
      ] : []}
    />
  );
}
