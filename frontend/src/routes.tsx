import { Navigate, Outlet, Route, Routes, useLocation, useNavigate, useOutletContext, useParams } from "react-router";
import { NoPermission } from "@/components/ui/states";
import { Loaded } from "@/components/ui/loaded";
import { type HackathonDetail, useHackathonData, useHackathons } from "@/features/hackathon/data";
import { SetupPage } from "@/features/hackathon/setup-page";
import { HomePage } from "@/features/home/home-page";
import { ComparePage } from "@/features/plagiarism/compare-page";
import { PlagiarismPage } from "@/features/plagiarism/plagiarism-page";
import { ProjectPage } from "@/features/projects/project-page";
import { ProjectsPage } from "@/features/projects/projects-page";
import { QueuePage } from "@/features/projects/queue-page";
import { UploadPage } from "@/features/projects/upload-page";
import { RubricPage } from "@/features/rubric/rubric-page";
import { AppShell } from "@/layout/app-shell";
import { HACKATHON_NAV, LIVE_PAGES } from "@/layout/nav";
import { type Me, useLogout } from "@/lib/session";

export interface PageContext { me: Me; hackathon: HackathonDetail }
export const usePage = () => useOutletContext<PageContext>();
const NAV = HACKATHON_NAV.filter((item) => LIVE_PAGES.has(item.path));

function HackathonShell({ me }: { me: Me }) {
  const { id = "" } = useParams();
  const [, , , section = "", item] = useLocation().pathname.split("/");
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
      navGroups={hackathon.data ? [{ label: "This hackathon", items: NAV.filter((n) => n.roles.includes(me.role)).map((n) => ({ ...n, href: `${base}/${n.path}` })) }] : undefined}
      hackathons={list.data && { items: list.data.items, currentId: id, onSelect: (next) => navigate(`/h/${next}/${section}`) }}
      crumbs={[
        { label: "Hackathons", href: "/" },
        ...(hackathon.data ? [{ label: hackathon.data.name, href: `${base}/projects` }] : []),
        ...(page ? [{ label: page.label, href: `${base}/${page.path}` }] : []),
        ...(page && item ? [{ label: section === "plagiarism" ? "Compare" : "Project" }] : []),
      ]}
    >
      <Loaded query={hackathon} label="Loading the hackathon">
        {(data) => (page && !page.roles.includes(me.role) ? <NoPermission /> : <Outlet key={data.id} context={{ me, hackathon: data } satisfies PageContext} />)}
      </Loaded>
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
        <Route path="plagiarism" element={<PlagiarismPage />} />
        <Route path="plagiarism/:matchId" element={<ComparePage />} />
        <Route path="upload" element={<UploadPage />} />
        <Route path="queue" element={<QueuePage />} />
        <Route path="rubric" element={<RubricPage />} />
        <Route path="setup" element={<SetupPage />} />
      </Route>
      <Route path="*" element={<HomePage me={me} />} />
    </Routes>
  );
}
