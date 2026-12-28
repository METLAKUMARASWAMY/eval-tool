import {
  BookOpenCheck, ChartColumn, ClipboardCheck, Copy, FileClock, FileText, FolderArchive, FolderCog, FolderOpen, Gauge, Globe, LayoutDashboard,
  ListChecks, ListOrdered, type LucideIcon, Settings, Trophy, Upload, Users,
} from "lucide-react";
import type { Role } from "@/lib/session";

export interface NavItem {
  label: string;
  path: string;
  icon: LucideIcon;
  roles: Role[];
}

const ALL: Role[] = ["ADMIN", "REVIEWER", "VIEWER"];

/** The menu shows only what a role can use. The server checks access again on every request. */
export const HACKATHON_NAV: NavItem[] = [
  { label: "Dashboard", path: "dashboard", icon: LayoutDashboard, roles: ALL },
  { label: "Problem statement", path: "problem", icon: FileText, roles: ALL },
  { label: "Projects", path: "projects", icon: FolderArchive, roles: ALL },
  { label: "Results", path: "results", icon: Trophy, roles: ALL },
  { label: "Review queue", path: "reviews", icon: ClipboardCheck, roles: ["ADMIN", "REVIEWER"] },
  { label: "Plagiarism", path: "plagiarism", icon: Copy, roles: ["ADMIN"] },
  { label: "Upload", path: "upload", icon: Upload, roles: ["ADMIN"] },
  { label: "Queue", path: "queue", icon: ListOrdered, roles: ["ADMIN"] },
  { label: "Rubric", path: "rubric", icon: ListChecks, roles: ALL },
  { label: "Publish", path: "publish", icon: Globe, roles: ["ADMIN"] },
  { label: "Setup", path: "setup", icon: FolderCog, roles: ["ADMIN"] },
];

/** A calibration set has no results, reviews or publishing, and one page of its own. */
export const CALIBRATION_NAV: NavItem[] = [
  { label: "Runs and scores", path: "calibration", icon: Gauge, roles: ["ADMIN"] },
  ...HACKATHON_NAV.filter((n) => ["problem", "projects", "plagiarism", "upload", "queue", "rubric", "setup"].includes(n.path)),
];

/** Pages that work with real data. The others are in the design preview until their phase. */
export const LIVE_PAGES = new Set(["problem", "projects", "plagiarism", "upload", "queue", "rubric", "setup", "reviews", "publish", "accounts", "dashboard", "results", "usage", "calibration", "audit", "settings"]);

export const GENERAL_NAV: NavItem[] = [
  { label: "Accounts", path: "accounts", icon: Users, roles: ["ADMIN"] },
  { label: "Usage", path: "usage", icon: ChartColumn, roles: ["ADMIN"] },
  { label: "Calibration", path: "calibration", icon: Gauge, roles: ["ADMIN"] },
  { label: "Audit log", path: "audit", icon: FileClock, roles: ["ADMIN"] },
  { label: "Settings", path: "settings", icon: Settings, roles: ["ADMIN"] },
];

/** For Admins, on every page: what does not belong to one hackathon. */
export const generalGroups = (role: Role) => {
  const items = GENERAL_NAV.filter((n) => LIVE_PAGES.has(n.path) && n.roles.includes(role)).map((n) => ({ ...n, href: `/${n.path}` }));
  return items.length ? [{ label: "Organisation", items }] : [];
};
export const HOME_NAV = { label: "Hackathons", path: "", icon: FolderOpen, roles: ALL, href: "/" };

export const DESIGN_NAV: NavItem = { label: "Design system", path: "design", icon: BookOpenCheck, roles: ALL };
