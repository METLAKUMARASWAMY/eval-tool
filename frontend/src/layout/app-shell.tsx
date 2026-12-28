import { ChevronDown, ChevronRight, CircleUser, KeyRound, LogOut, Menu as MenuIcon, Moon, PanelLeftClose, PanelLeftOpen, Sun } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, NavLink } from "react-router";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Menu, MenuChoice, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import type { NavItem } from "@/layout/nav";
import { cn } from "@/lib/cn";
import { ROLE_LABEL, type Role } from "@/lib/session";
import { setDark, useDark } from "@/lib/theme";

export interface ShellProps {
  user: { name: string; role: Role };
  onSignOut: () => void;
  onChangePassword?: () => void;
  navGroups?: { label?: string; items: (NavItem & { href: string })[] }[];
  hackathons?: { items: { id: string; name: string }[]; currentId: string; onSelect: (id: string) => void };
  search?: ReactNode;
  crumbs: { label: string; href?: string }[];
  banner?: ReactNode;
  children: ReactNode;
}

const Brand = ({ compact }: { compact?: boolean }) => (
  <span className="flex min-w-0 items-center gap-2.5 font-semibold">
    <img src="/favicon.svg" alt="" className="size-7" />
    {!compact && <span className="truncate">Hackathon Evaluation</span>}
  </span>
);

function Nav({ groups = [], compact, onNavigate }: { groups: ShellProps["navGroups"]; compact?: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="Main" className="grid gap-4">
      {groups.map((group, index) => (
        <div key={group.label ?? index}>
          {group.label && !compact && <p className="mb-1 px-2.5 text-xs font-medium text-muted">{group.label}</p>}
          <ul className="grid gap-0.5">
            {group.items.map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <NavLink
                  to={href}
                  onClick={onNavigate}
                  aria-label={compact ? label : undefined}
                  title={compact ? label : undefined}
                  className={({ isActive }) =>
                    cn(
                      // A little less tall on a laptop of 768 px, so that the whole menu is visible.
                      "flex h-9 items-center gap-2.5 rounded-md px-2.5 font-medium lg:[@media(max-height:820px)]:h-8",
                      compact && "justify-center",
                      isActive ? "bg-primary-soft text-primary" : "text-muted hover:bg-subtle hover:text-text",
                    )
                  }
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {!compact && label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function AppShell({ user, onSignOut, onChangePassword, navGroups, hackathons, search, crumbs, banner, children }: ShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const dark = useDark();
  const current = hackathons?.items.find((h) => h.id === hackathons.currentId);
  const hasNav = Boolean(navGroups?.length);

  return (
    <div className="flex min-h-dvh">
      <a href="#content" className="fixed top-2 left-2 z-50 -translate-y-20 rounded-md bg-primary px-4 py-2 font-medium text-on-primary focus:translate-y-0">
        Skip to content
      </a>
      {hasNav && (
        <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-surface lg:flex", collapsed ? "w-16" : "w-60")}>
          <div className={cn("flex h-14 items-center border-b px-4", collapsed && "justify-center px-0")}><Brand compact={collapsed} /></div>
          <div className="flex-1 overflow-y-auto p-3"><Nav groups={navGroups} compact={collapsed} /></div>
          <div className="border-t p-3">
            <Button variant="ghost" className={cn("w-full px-2.5 text-muted", collapsed ? "justify-center" : "justify-start")} onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? "Expand menu" : undefined}>
              {collapsed ? <PanelLeftOpen aria-hidden /> : <><PanelLeftClose aria-hidden />Collapse menu</>}
            </Button>
          </div>
        </aside>
      )}
      <Dialog side="left" open={drawer} onOpenChange={setDrawer} title="Menu">
        <Nav groups={navGroups} onNavigate={() => setDrawer(false)} />
      </Dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-surface px-3 sm:px-6">
          {hasNav ? (
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu"><MenuIcon /></Button>
          ) : <Brand />}
          {hackathons && current && (
            <Menu trigger={
              <Button variant="ghost" className="min-w-0 shrink px-2.5" aria-label={`Hackathon: ${current.name}. Change hackathon`}>
                <span className="truncate">{current.name}</span><ChevronDown aria-hidden />
              </Button>
            }>
              <MenuLabel>Hackathons</MenuLabel>
              {hackathons.items.map((h) => (
                <MenuChoice key={h.id} checked={h.id === current.id} onSelect={() => hackathons.onSelect(h.id)}>{h.name}</MenuChoice>
              ))}
            </Menu>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {search}
            <Button variant="ghost" size="icon" onClick={() => setDark(!dark)} aria-label={dark ? "Use light mode" : "Use dark mode"}>
              {dark ? <Sun /> : <Moon />}
            </Button>
            <Menu align="end" trigger={
              <Button variant="ghost" className="px-2" aria-label={`Account: ${user.name}`}>
                <CircleUser aria-hidden /><span className="hidden max-w-40 truncate md:inline">{user.name}</span><ChevronDown aria-hidden />
              </Button>
            }>
              <div className="px-2.5 py-1.5">
                <p className="font-medium break-words">{user.name}</p>
                <p className="text-[13px] text-muted">{ROLE_LABEL[user.role]}</p>
              </div>
              <MenuSeparator />
              {onChangePassword && <MenuItem onSelect={onChangePassword}><KeyRound aria-hidden />Change password</MenuItem>}
              <MenuItem onSelect={onSignOut}><LogOut aria-hidden />Sign out</MenuItem>
            </Menu>
          </div>
        </header>
        {banner}
        <main id="content" tabIndex={-1} className="mx-auto w-full max-w-[90rem] flex-1 px-4 py-5 outline-none sm:px-6">
          {crumbs.length > 1 && (
            <nav aria-label="Breadcrumb" className="mb-3">
              <ol className="flex flex-wrap items-center gap-1 text-[13px] text-muted">
                {crumbs.map((crumb, index) => (
                  <li key={crumb.label} className="flex min-w-0 items-center gap-1">
                    {index > 0 && <ChevronRight className="size-3.5 shrink-0" aria-hidden />}
                    {crumb.href && index < crumbs.length - 1
                      ? <Link to={crumb.href} className="underline-offset-3 hover:text-text hover:underline">{crumb.label}</Link>
                      : <span aria-current={index === crumbs.length - 1 ? "page" : undefined}>{crumb.label}</span>}
                  </li>
                ))}
              </ol>
            </nav>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
