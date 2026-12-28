import { Hammer } from "lucide-react";
import { useState } from "react";
import { Navigate, Outlet, type RouteObject, useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router";
import { type Status, STATUSES, StatusBadge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/section";
import { EmptyState, NoPermission, Notice } from "@/components/ui/states";
import { DashboardView } from "@/features/dashboard/dashboard-view";
import { CodeViewer } from "@/features/review/code-viewer";
import { ReviewView } from "@/features/review/review-view";
import { query } from "@/features/results/filters";
import { AppShell } from "@/layout/app-shell";
import { DESIGN_NAV, GENERAL_NAV, HACKATHON_NAV, type NavItem } from "@/layout/nav";
import { SearchBox } from "@/layout/search";
import { formatMark } from "@/lib/marks";
import { ROLE_LABEL, type Role } from "@/lib/session";
import { DesignPage } from "@/preview/design-page";
import { SAMPLE_HACKATHONS, sampleDashboard, sampleProjects } from "@/preview/sample-dashboard";
import { SAMPLE_REVIEW } from "@/preview/sample-review";

const BASE = "/preview";
const BUILT = [...HACKATHON_NAV, ...GENERAL_NAV, DESIGN_NAV];
interface Context { role: Role; hackathon: (typeof SAMPLE_HACKATHONS)[number] }

/** The search of the top bar, with the made-up teams. */
function TeamSearch({ items }: { items: { id: string; label: string; detail: string; href: string }[] }) {
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase();
  const found = words ? items.filter((i) => i.label.toLowerCase().includes(words)).slice(0, 8) : [];
  return (
    <SearchBox title="Search teams" field="Team name" text={text} onText={setText}
      status={words ? (found.length ? `${found.length} shown` : "No team matches that name.") : "Results appear as you type."}
      groups={[{ items: found.map((i) => ({ key: i.id, label: i.label, href: i.href, side: i.detail })) }]} />
  );
}

function PreviewShell() {
  const [role, setRole] = useState<Role>("ADMIN");
  const [hackathonId, setHackathonId] = useState("campus");
  const hackathon = SAMPLE_HACKATHONS.find((h) => h.id === hackathonId)!;
  const [, , section = "", item] = useLocation().pathname.split("/");
  const navigate = useNavigate();
  const page = BUILT.find((item) => item.path === section);
  const links = (items: NavItem[]) => items.filter((i) => i.roles.includes(role)).map((i) => ({ ...i, href: `${BASE}/${i.path}` }));
  const isReview = section === "reviews" && Boolean(item);
  const allowed = page?.roles.includes(role) ?? true;
  const general = links(GENERAL_NAV);
  return (
    <AppShell
      user={{ name: `Sample ${ROLE_LABEL[role]}`, role }}
      onSignOut={() => navigate("/")}
      navGroups={[{ label: "This hackathon", items: links(HACKATHON_NAV) }, ...(general.length ? [{ label: "Organisation", items: general }] : []), { label: "Preview", items: links([DESIGN_NAV]) }]}
      hackathons={{ items: SAMPLE_HACKATHONS, currentId: hackathonId, onSelect: setHackathonId }}
      search={<TeamSearch items={sampleProjects(hackathon).map((p) => ({ id: p.id, label: p.team, detail: p.final === null ? "No final score" : formatMark(p.final), href: `${BASE}/results?search=${encodeURIComponent(p.team)}` }))} />}
      crumbs={
        isReview
          ? [{ label: hackathon.name, href: `${BASE}/dashboard` }, { label: "Review queue", href: `${BASE}/reviews` }, { label: SAMPLE_REVIEW.team }]
          : HACKATHON_NAV.includes(page!) ? [{ label: hackathon.name, href: `${BASE}/dashboard` }, { label: page!.label }] : []
      }
      banner={
        <aside aria-label="Design preview" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b bg-primary-soft px-4 py-1.5 text-[13px] sm:px-6">
          <p><strong className="font-semibold">Design preview.</strong> All teams and numbers are made up. Nothing is saved.</p>
          <label className="flex items-center gap-2 sm:ml-auto">View as
            <select className="h-7 rounded-sm border border-control bg-surface px-1.5 text-text" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
          </label>
        </aside>
      }
    >
      {allowed ? <Outlet context={{ role, hackathon } satisfies Context} /> : <NoPermission />}
    </AppShell>
  );
}

function DashboardPreview() {
  const { role, hackathon } = useOutletContext<Context>();
  return (
    <DashboardView
      key={hackathon.id}
      hackathon={hackathon.name}
      data={sampleDashboard(hackathon, role === "VIEWER")}
      resultsHref={(filters) => `${BASE}/results?${query(filters)}`}
      reviewHref={role === "VIEWER" ? undefined : `${BASE}/reviews/sample`}
    />
  );
}

function ReviewPreview() {
  const [note, setNote] = useState("");
  return (
    <ReviewView
      data={SAMPLE_REVIEW}
      code={(target, onClose) => <CodeViewer files={SAMPLE_REVIEW.files} target={target} onClose={onClose} />}
      onSubmit={async (_, total) => setNote(`The form is complete, with a total of ${formatMark(total)}. This is a preview, so nothing was saved.`)}
      submitNote={note && <Notice tone="success" role="status" className="mt-3">{note}</Notice>}
    />
  );
}

function LaterPage() {
  const { section = "" } = useParams();
  const [params] = useSearchParams();
  const page = BUILT.find((item) => item.path === section);
  if (!page) return <Navigate to={`${BASE}/dashboard`} replace />;
  const status = STATUSES.find((s) => s === params.get("status")) as Status | undefined;
  const team = params.get("search");
  return (
    <>
      <PageHeader title={page.label} />
      <div className="mt-5 rounded-md border bg-surface shadow-sm">
        <EmptyState icon={Hammer} title="This screen is ready">
          {status && <p>The link will open the list filtered to <StatusBadge status={status} />.</p>}
          {team && <p>The search will open <strong className="font-semibold">{team}</strong>.</p>}
          <p>Sign in and open a hackathon to use it with real data.</p>
        </EmptyState>
      </div>
    </>
  );
}

export const previewRoutes: RouteObject[] = [
  {
    path: BASE,
    element: <PreviewShell />,
    children: [
      { index: true, element: <Navigate to={`${BASE}/design`} replace /> },
      { path: "design", element: <DesignPage /> },
      { path: "dashboard", element: <DashboardPreview /> },
      { path: "reviews/sample", element: <ReviewPreview /> },
      { path: ":section", element: <LaterPage /> },
    ],
  },
];
