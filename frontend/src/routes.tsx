import type { ReactNode } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate, useOutletContext, useParams } from "react-router";
import { NoPermission } from "@/components/ui/states";
import { Loaded } from "@/components/ui/loaded";
import { AccountsPage } from "@/features/accounts/accounts-page";
import { type HackathonDetail, useHackathonData, useHackathons } from "@/features/hackathon/data";
import { SetupPage } from "@/features/hackathon/setup-page";
import { HomePage } from "@/features/home/home-page";
import { ComparePage } from "@/features/plagiarism/compare-page";
import { PlagiarismPage } from "@/features/plagiarism/plagiarism-page";
import { ProjectPage } from "@/features/projects/project-page";
import { ProjectsPage } from "@/features/projects/projects-page";
import { QueuePage } from "@/features/projects/queue-page";
import { UploadPage } from "@/features/projects/upload-page";
import { PublishPage } from "@/features/publish/publish-page";
import { ReportPage } from "@/features/report/report-page";
import { QueuePage as ReviewQueuePage } from "@/features/review/queue-page";
import { ReviewPage } from "@/features/review/review-page";
import { RubricPage } from "@/features/rubric/rubric-page";
import { AppShell } from "@/layout/app-shell";
import { HACKATHON_NAV, HOME_NAV, LIVE_PAGES, generalGroups } from "@/layout/nav";
import { type Me, useLogout } from "@/lib/session";

export interface PageContext { me: Me; hackathon: HackathonDetail }
export const usePage = () => useOutletContext<PageContext>();
const NAV = HACKATHON_NAV.filter((item) => LIVE_PAGES.has(item.path));

function HackathonShell({ me }: { me: Me }) {
  const { id = "" } = useParams();
  const [, , , section = "", item, part] = useLocation().pathname.split("/");
  const navigate = useNavigate();
  const logout = useLogout();
  const list = useHackathons();
  const hackathon = useHackathonData<HackathonDetail>(id, "");
  const page = NAV.find((n) => n.path === section);
  const base = `/h/${id}`;
  return (
    <AppShell
      user={me}
      onSignOut={() => logout.mutate()}
      navGroups={[
        ...(hackathon.data ? [{ label: "This hackathon", items: NAV.filter((n) => n.roles.includes(me.role)).map((n) => ({ ...n, href: `${base}/${n.path}` })) }] : []),
        ...generalGroups(me.role),
      ]}
      hackathons={list.data && { items: list.data.items, currentId: id, onSelect: (next) => navigate(`/h/${next}/${section}`) }}
      crumbs={[
        { label: "Hackathons", href: "/" },
        ...(hackathon.data ? [{ label: hackathon.data.name, href: `${base}/projects` }] : []),
        ...(page ? [{ label: page.label, href: `${base}/${page.path}` }] : []),
        ...(page && item ? [{ label: { plagiarism: "Compare", reviews: "Review" }[section] ?? "Project", href: `${base}/${section}/${item}` }] : []),
        ...(page && item && part ? [{ label: "Report" }] : []),
      ]}
    >
      <Loaded query={hackathon} label="Loading the hackathon">
        {(data) => (page && !page.roles.includes(me.role) ? <NoPermission /> : <Outlet key={data.id} context={{ me, hackathon: data } satisfies PageContext} />)}
      </Loaded>
    </AppShell>
  );
}

/** Pages outside a hackathon. */
function GeneralShell({ me, page, children }: { me: Me; page?: string; children: ReactNode }) {
  const logout = useLogout();
  const groups = generalGroups(me.role);
  return (
    <AppShell user={me} onSignOut={() => logout.mutate()} crumbs={page ? [{ label: "Hackathons", href: "/" }, { label: page }] : []}
      navGroups={groups.length ? [{ items: [HOME_NAV] }, ...groups] : undefined}>
      {children}
    </AppShell>
  );
}

export function AppRoutes({ me }: { me: Me }) {
  return (
    <Routes>
      <Route path="/h/:id" element={<HackathonShell me={me} />}>
        <Route index element={<Navigate to="projects" replace />} />
        <Route path="projects" element={<ProjectsPage />} />
        <Route path="projects/:projectId" element={<ProjectPage />} />
        <Route path="projects/:projectId/report" element={<ReportPage />} />
        <Route path="reviews" element={<ReviewQueuePage />} />
        <Route path="reviews/:projectId" element={<ReviewPage />} />
        <Route path="publish" element={<PublishPage />} />
        <Route path="plagiarism" element={<PlagiarismPage />} />
        <Route path="plagiarism/:matchId" element={<ComparePage />} />
        <Route path="upload" element={<UploadPage />} />
        <Route path="queue" element={<QueuePage />} />
        <Route path="rubric" element={<RubricPage />} />
        <Route path="setup" element={<SetupPage />} />
      </Route>
      <Route path="/accounts" element={<GeneralShell me={me} page="Accounts">{me.role === "ADMIN" ? <AccountsPage me={me} /> : <NoPermission />}</GeneralShell>} />
      <Route path="*" element={<GeneralShell me={me}><HomePage me={me} /></GeneralShell>} />
    </Routes>
  );
}
