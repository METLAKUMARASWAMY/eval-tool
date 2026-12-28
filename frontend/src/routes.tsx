import { type ReactNode, Suspense, lazy } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate, useOutletContext, useParams } from "react-router";
import { LoadingRows, NoPermission } from "@/components/ui/states";
import { Loaded } from "@/components/ui/loaded";
import { AccountsPage } from "@/features/accounts/accounts-page";
import { AuditPage } from "@/features/audit/audit-page";
import { ChangePasswordPage } from "@/features/auth/auth-page";
import { CalibrationPage } from "@/features/calibration/calibration-page";
import { CalibrationSetsPage } from "@/features/calibration/sets-page";
import { type HackathonDetail, useHackathonData, useHackathons } from "@/features/hackathon/data";
import { SetupPage } from "@/features/hackathon/setup-page";
import { HomePage } from "@/features/home/home-page";
import { ComparePage } from "@/features/plagiarism/compare-page";
import { PlagiarismPage } from "@/features/plagiarism/plagiarism-page";
import { ProblemPage } from "@/features/problem/problem-page";
import { ProjectPage } from "@/features/projects/project-page";
import { ProjectsPage } from "@/features/projects/projects-page";
import { QueuePage } from "@/features/projects/queue-page";
import { UploadPage } from "@/features/projects/upload-page";
import { PublishPage } from "@/features/publish/publish-page";
import { ReportPage } from "@/features/report/report-page";
import { QueuePage as ReviewQueuePage } from "@/features/review/queue-page";
import { ReviewPage } from "@/features/review/review-page";
import { ResultsPage } from "@/features/results/results-page";
import { RubricPage } from "@/features/rubric/rubric-page";
import { SettingsPage } from "@/features/settings/settings-page";
import { AppShell } from "@/layout/app-shell";
import { CALIBRATION_NAV, HACKATHON_NAV, HOME_NAV, LIVE_PAGES, generalGroups } from "@/layout/nav";
import { GlobalSearch } from "@/layout/search";
import { type Me, useLogout } from "@/lib/session";

export interface PageContext { me: Me; hackathon: HackathonDetail }
export const usePage = () => useOutletContext<PageContext>();
// The charts are large, so they are loaded only with the pages that show them.
const DashboardPage = lazy(() => import("@/features/dashboard/dashboard-page"));
const UsagePage = lazy(() => import("@/features/usage/usage-page"));
const Later = ({ children }: { children: ReactNode }) => <Suspense fallback={<LoadingRows label="Loading the page" />}>{children}</Suspense>;
const NAV = HACKATHON_NAV.filter((item) => LIVE_PAGES.has(item.path));

function HackathonShell({ me }: { me: Me }) {
  const { id = "" } = useParams();
  const [, , , section = "", item, part] = useLocation().pathname.split("/");
  const navigate = useNavigate();
  const logout = useLogout();
  const list = useHackathons();
  const hackathon = useHackathonData<HackathonDetail>(id, "");
  const calibration = hackathon.data?.is_calibration ?? false;
  const nav = calibration ? CALIBRATION_NAV : NAV;
  const page = nav.find((n) => n.path === section);
  const base = `/h/${id}`;
  return (
    <AppShell
      user={me}
      onSignOut={() => logout.mutate()}
      onChangePassword={() => void navigate("/password")}
      search={<GlobalSearch viewer={me.role === "VIEWER"} />}
      navGroups={[
        ...(hackathon.data ? [{ label: calibration ? "This calibration set" : "This hackathon", items: nav.filter((n) => n.roles.includes(me.role)).map((n) => ({ ...n, href: `${base}/${n.path}` })) }] : []),
        ...generalGroups(me.role),
      ]}
      hackathons={list.data && !calibration ? { items: list.data.items, currentId: id, onSelect: (next) => navigate(`/h/${next}/${section}`) } : undefined}
      crumbs={[
        calibration ? { label: "Calibration sets", href: "/calibration" } : { label: "Hackathons", href: "/" },
        ...(hackathon.data ? [{ label: hackathon.data.name, href: base }] : []),
        ...(page ? [{ label: page.label, href: `${base}/${page.path}` }] : []),
        ...(page && item ? [{ label: { plagiarism: "Compare", reviews: "Review" }[section] ?? "Project", href: `${base}/${section}/${item}` }] : []),
        ...(page && item && part ? [{ label: "Report" }] : []),
      ]}
    >
      <Loaded query={hackathon} label="Loading the hackathon" page>
        {(data) => ((page && !page.roles.includes(me.role)) || (section === "calibration" && me.role !== "ADMIN") ? <NoPermission /> : <Outlet key={data.id} context={{ me, hackathon: data } satisfies PageContext} />)}
      </Loaded>
    </AppShell>
  );
}

const FirstPage = () => <Navigate to={usePage().hackathon.is_calibration ? "calibration" : "dashboard"} replace />;

/** Pages outside a hackathon. */
function GeneralShell({ me, page, children }: { me: Me; page?: string; children: ReactNode }) {
  const logout = useLogout();
  const groups = generalGroups(me.role);
  const navigate = useNavigate();
  return (
    <AppShell user={me} onSignOut={() => logout.mutate()} onChangePassword={() => void navigate("/password")} search={<GlobalSearch viewer={me.role === "VIEWER"} />} crumbs={page ? [{ label: "Hackathons", href: "/" }, { label: page }] : []}
      navGroups={groups.length ? [{ items: [HOME_NAV] }, ...groups] : undefined}>
      {children}
    </AppShell>
  );
}

export function AppRoutes({ me }: { me: Me }) {
  return (
    <Routes>
      <Route path="/h/:id" element={<HackathonShell me={me} />}>
        <Route index element={<FirstPage />} />
        <Route path="dashboard" element={<Later><DashboardPage /></Later>} />
        <Route path="results" element={<ResultsPage />} />
        <Route path="calibration" element={<CalibrationPage />} />
        <Route path="problem" element={<ProblemPage />} />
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
      <Route path="/password" element={<GeneralShell me={me} page="Change password"><ChangePasswordPage /></GeneralShell>} />
      <Route path="/accounts" element={<GeneralShell me={me} page="Accounts">{me.role === "ADMIN" ? <AccountsPage me={me} /> : <NoPermission />}</GeneralShell>} />
      {([["calibration", "Calibration", <CalibrationSetsPage />], ["usage", "Usage", <Later><UsagePage /></Later>], ["audit", "Audit log", <AuditPage />], ["settings", "Settings", <SettingsPage />]] as const).map(([path, title, element]) => (
        <Route key={path} path={`/${path}`} element={<GeneralShell me={me} page={title}>{me.role === "ADMIN" ? element : <NoPermission />}</GeneralShell>} />
      ))}
      <Route path="*" element={<GeneralShell me={me}><HomePage me={me} /></GeneralShell>} />
    </Routes>
  );
}
