import {
  BookOpenCheck, ChartColumn, ClipboardCheck, Copy, FileClock, FolderArchive, FolderCog, Gauge, LayoutDashboard,
  ListChecks, ListOrdered, type LucideIcon, Settings, Trophy, Upload,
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
  { label: "Projects", path: "projects", icon: FolderArchive, roles: ALL },
  { label: "Results", path: "results", icon: Trophy, roles: ALL },
  { label: "Review queue", path: "reviews", icon: ClipboardCheck, roles: ["ADMIN", "REVIEWER"] },
  { label: "Plagiarism", path: "plagiarism", icon: Copy, roles: ["ADMIN"] },
  { label: "Upload", path: "upload", icon: Upload, roles: ["ADMIN"] },
  { label: "Queue", path: "queue", icon: ListOrdered, roles: ["ADMIN"] },
  { label: "Rubric", path: "rubric", icon: ListChecks, roles: ALL },
  { label: "Setup", path: "setup", icon: FolderCog, roles: ["ADMIN"] },
];

/** Pages that work with real data. The others are in the design preview until their phase. */
export const LIVE_PAGES = new Set(["projects", "plagiarism", "upload", "queue", "rubric", "setup"]);

export const GENERAL_NAV: NavItem[] = [
  { label: "Usage", path: "usage", icon: ChartColumn, roles: ["ADMIN"] },
  { label: "Calibration", path: "calibration", icon: Gauge, roles: ["ADMIN"] },
  { label: "Audit log", path: "audit", icon: FileClock, roles: ["ADMIN"] },
  { label: "Settings", path: "settings", icon: Settings, roles: ["ADMIN"] },
];

export const DESIGN_NAV: NavItem = { label: "Design system", path: "design", icon: BookOpenCheck, roles: ALL };
