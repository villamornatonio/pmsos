"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  Boxes,
  ChartNoAxesCombined,
  ClipboardCheck,
  ClipboardList,
  Factory,
  HelpCircle,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PackageSearch,
  Settings,
  ShieldCheck,
  Users,
  Warehouse,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { CurrentUser } from "@/lib/access";
import { canAccessSection } from "@/lib/access";
import { LogoutButton } from "@/components/logout-button";

const navigation = [
  { name: "Dashboard", href: "/", icon: LayoutDashboard },
  { name: "Job Orders", href: "/job-orders", icon: ClipboardList },
  { name: "Production", href: "/production", icon: Factory },
  { name: "Warehouse", href: "/warehouse", icon: Warehouse },
  { name: "Inventory", href: "/inventory", icon: PackageSearch },
  { name: "Packaging", href: "/packaging", icon: Boxes },
  { name: "Quality Control", href: "/quality-control", icon: ClipboardCheck },
  { name: "Reports", href: "/reports", icon: ChartNoAxesCombined },
  { name: "Users", href: "/users", icon: Users },
  { name: "Settings", href: "/settings", icon: Settings },
];

export function AppShell({
  children,
  user,
  localAuth,
  qcPendingCount,
}: {
  children: ReactNode;
  user: CurrentUser | null;
  localAuth: boolean;
  qcPendingCount: number;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setSidebarCollapsed(
        localStorage.getItem("pms-sidebar-collapsed") === "true",
      );
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const authRoute = [
    "/login",
    "/setup",
    "/forgot-password",
    "/reset-password",
  ].includes(pathname);

  if (authRoute) {
    return <>{children}</>;
  }

  return (
    <div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`}>
        <div className="brand-row">
          <span className="brand-mark" aria-hidden="true">
            <Boxes strokeWidth={1.8} />
          </span>
          <div className="brand-copy">
            <strong>Forage</strong>
            <span>Production OS</span>
          </div>
          <button
            className="mobile-close icon-button"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
          >
            <X />
          </button>
          <button
            className="sidebar-collapse icon-button"
            aria-label={sidebarCollapsed ? "Expand navigation" : "Minimize navigation"}
            aria-pressed={sidebarCollapsed}
            title={sidebarCollapsed ? "Expand navigation" : "Minimize navigation"}
            onClick={() => {
              const next = !sidebarCollapsed;
              setSidebarCollapsed(next);
              localStorage.setItem("pms-sidebar-collapsed", String(next));
            }}
          >
            {sidebarCollapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </button>
        </div>

        <nav className="primary-nav" aria-label="Main navigation">
          <p className="nav-label">Workspace</p>
          {navigation
            .filter((item) =>
              canAccessSection(user, item.href === "/" ? "dashboard" : item.href.slice(1)),
            )
            .map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                className={`nav-link ${active ? "active" : ""}`}
                onClick={() => setMobileOpen(false)}
                title={sidebarCollapsed ? item.name : undefined}
              >
                <Icon />
                <span>{item.name}</span>
                {item.href === "/quality-control" && qcPendingCount > 0 && (
                  <b>{qcPendingCount}</b>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <Link href="/help" className="nav-link">
            <HelpCircle />
            <span>Help &amp; support</span>
          </Link>
          {user && <LogoutButton local={localAuth} />}
          <div className="profile-card">
            <span className="profile-avatar">
              {initials(user?.name ?? "Guest")}
            </span>
            <div>
              <strong>{user?.name ?? "Guest"}</strong>
              <small>{roleLabel(user?.roles ?? [])}</small>
            </div>
            <ShieldCheck />
          </div>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <button
            className="mobile-menu icon-button"
            aria-label="Open navigation"
            onClick={() => setMobileOpen(true)}
          >
            <Menu />
          </button>
          <div className="breadcrumb">
            <span>Production OS</span>
            <i>/</i>
            <strong>
              {navigation.find((item) =>
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href),
              )?.name ?? "Workspace"}
            </strong>
          </div>
          <div className="topbar-actions">
            <span className="system-status">
              <i />
              All systems operational
            </span>
            <button className="icon-button" aria-label="Notifications">
              <Bell />
              <span className="notification-dot" />
            </button>
          </div>
        </header>
        <main className="page-container">{children}</main>
      </div>
      {mobileOpen && (
        <button
          className="sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
        />
      )}
    </div>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function roleLabel(roles: CurrentUser["roles"]): string {
  return roles.length
    ? roles.map((role) => role.replace("TEAM_LEADER", "Team Leader").toLowerCase()).join(", ")
    : "No role assigned";
}
