"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  ChevronDown,
  Database,
  Folder,
  FolderKanban,
  GitBranch,
  LayoutDashboard,
  Home,
  LineChart,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  ShieldAlert,
  Sparkles,
} from "lucide-react";

import { fetchHomeProjects } from "@/lib/api/dashboard";
import { cn } from "@/lib/utils";
import { Project } from "@/types/project";

type NavItem = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  href: string;
  exact?: boolean;
};

const ACTIVE_PROJECT_STORAGE_KEY = "evals-active-project-id";

const primaryNav: NavItem[] = [
  { label: "Home", icon: Home, href: "/dashboard", exact: true },
];

const secondaryNav: NavItem[] = [
  { label: "Connectors", icon: PlugZap, href: "/dashboard/connectors" },
  { label: "Pipelines", icon: GitBranch, href: "/dashboard/pipelines" },
  { label: "Datasets", icon: Database, href: "/dashboard/datasets" },
  { label: "Prompts", icon: MessageSquareText, href: "/dashboard/prompts" },
  { label: "Metrics", icon: LineChart, href: "/dashboard/metrics" },
];

function isActive(pathname: string, item: NavItem) {
  if (item.exact) {
    return pathname === item.href;
  }

  return pathname.startsWith(item.href);
}

function formatProjectLabel(projectId: string) {
  return projectId
    .split(/[-_]/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function Sidebar() {
  const pathname = usePathname();
  const matchedProjectId = pathname.match(/^\/dashboard\/projects\/([^/]+)/)?.[1];
  const [projects, setProjects] = useState<Project[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const [storedProjectId, setStoredProjectId] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.style.setProperty(
      "--sidebar-width",
      collapsed ? "64px" : "200px",
    );
    return () => {
      document.documentElement.style.removeProperty("--sidebar-width");
    };
  }, [collapsed]);

  useEffect(() => {
    setStoredProjectId(window.localStorage.getItem(ACTIVE_PROJECT_STORAGE_KEY));
  }, []);

  useEffect(() => {
    if (!matchedProjectId) return;
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, matchedProjectId);
    setStoredProjectId(matchedProjectId);
  }, [matchedProjectId]);

  useEffect(() => {
    let subscribed = true;

    async function loadProjects() {
      try {
        const data = await fetchHomeProjects();
        if (subscribed) {
          setProjects(data);
        }
      } catch {
        if (subscribed) {
          setProjects([]);
        }
      }
    }

    void loadProjects();

    return () => {
      subscribed = false;
    };
  }, []);

  const activeProjectId = matchedProjectId ?? storedProjectId;
  const fallbackProject = useMemo<Project>(
    () => ({
      id: activeProjectId ?? projects[0]?.id ?? "project",
      name:
        (activeProjectId
          ? formatProjectLabel(activeProjectId)
          : projects[0]?.name) ?? "Project",
      isSample: false,
      logStreams: 0,
      experiments: 0,
      lastModified: "-",
      created: "-",
      owner: "Workspace",
    }),
    [activeProjectId, projects],
  );
  const currentProject =
    projects.find((project) => project.id === activeProjectId) ??
    (!activeProjectId ? projects[0] : undefined) ??
    fallbackProject;

  const projectRoot = `/dashboard/projects/${currentProject.id}`;
  const projectNav: NavItem[] = [
    { label: "Test Runs", icon: FolderKanban, href: `${projectRoot}/test-runs` },
    { label: "Logs", icon: MessageSquareText, href: `${projectRoot}/logs` },
    { label: "Dashboard", icon: LayoutDashboard, href: `${projectRoot}/dashboard` },
    { label: "Experiments", icon: Sparkles, href: `${projectRoot}/experiments` },
    { label: "Red Team", icon: ShieldAlert, href: `${projectRoot}/red-team` },
    { label: "Annotations", icon: LineChart, href: `${projectRoot}/annotations` },
  ];

  return (
    <aside
      className={cn(
        "fixed left-0 top-0 z-20 hidden h-screen border-r border-gray-200/80 bg-white transition-[width] duration-200 lg:block",
        collapsed ? "w-16" : "w-[200px]",
      )}
    >
      <div className="flex h-full flex-col">
        <div className="flex h-14 items-center border-b border-gray-200/80 px-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-gray-900 text-white">
              <Sparkles className="h-4 w-4" />
            </span>
              {collapsed ? null : (
                <span className="text-base font-semibold text-gray-900">Evals</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setCollapsed((value) => !value)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-950"
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-2 py-5">
          <section className="space-y-1">
            <p className={cn("px-2 text-[11px] font-medium uppercase tracking-[0.08em] text-gray-950/40", collapsed && "sr-only")}>
              Navigation
            </p>
            {primaryNav.map((item) => {
              const Icon = item.icon;
              const active = isActive(pathname, item);

              return (
                <Link
                  key={item.label}
                  href={item.href}
                  className={cn(
                    "relative flex w-full items-center gap-2 rounded-md px-4 py-[7px] text-sm transition-colors",
                    collapsed && "justify-center px-2",
                    active
                      ? "bg-gray-100 text-gray-900 before:absolute before:left-0 before:h-4 before:w-0.5 before:rounded-full before:bg-[#534AB7]"
                      : "text-gray-600 hover:bg-gray-200 hover:text-gray-950",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {collapsed ? null : <span>{item.label}</span>}
                </Link>
              );
            })}
          </section>

          <section className="space-y-1">
            <p className={cn("px-2 text-[11px] font-medium uppercase tracking-[0.08em] text-gray-950/40", collapsed && "sr-only")}>
              Project
            </p>
            <div>
              <Link
                href={`${projectRoot}/test-runs`}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-4 py-[7px] text-sm text-gray-800 transition-colors hover:bg-gray-200 hover:text-gray-950",
                  collapsed && "justify-center px-2",
                )}
                title={currentProject.name}
              >
                <Folder className="h-4 w-4" />
                {collapsed ? null : (
                  <>
                    <span className="flex-1 text-left">{currentProject.name}</span>
                    <ChevronDown className="h-4 w-4 text-gray-400" />
                  </>
                )}
              </Link>

              <div
                className={cn(
                  "mt-1 space-y-0.5",
                  collapsed && "pl-0",
                )}
              >
                {projectNav.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(pathname, item);

                  return (
                    <Link
                      key={item.label}
                      href={item.href}
                      className={cn(
                        "relative flex w-full items-center gap-2 rounded-md px-4 py-[7px] text-sm transition-colors",
                        collapsed && "justify-center px-2",
                        active
                          ? "bg-gray-100 text-gray-900 before:absolute before:left-0 before:h-4 before:w-0.5 before:rounded-full before:bg-[#534AB7]"
                          : "text-gray-600 hover:bg-gray-200 hover:text-gray-950",
                      )}
                    >
                      <Icon className="h-4 w-4" />
                      {collapsed ? null : <span>{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="space-y-1">
            <p className={cn("px-2 text-[11px] font-medium uppercase tracking-[0.08em] text-gray-950/40", collapsed && "sr-only")}>
              Resources
            </p>
            {secondaryNav.map((item) => {
              const Icon = item.icon;
              const active = isActive(pathname, item);

              return (
                <Link
                  key={item.label}
                  href={item.href}
                  className={cn(
                    "relative flex w-full items-center gap-2 rounded-md px-4 py-[7px] text-sm transition-colors",
                    collapsed && "justify-center px-2",
                    active
                      ? "bg-gray-100 text-gray-900 before:absolute before:left-0 before:h-4 before:w-0.5 before:rounded-full before:bg-[#534AB7]"
                      : "text-gray-600 hover:bg-gray-200 hover:text-gray-950",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {collapsed ? null : <span>{item.label}</span>}
                </Link>
              );
            })}
          </section>
        </div>

        <div className="space-y-3 border-t border-gray-200/80 px-2 py-3">
          <Link
            href="/dashboard/docs"
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-4 py-[7px] text-sm text-gray-600 transition-colors hover:bg-gray-200 hover:text-gray-950",
              collapsed && "justify-center px-2",
            )}
            title="Docs"
          >
            <BookOpen className="h-4 w-4" />
            {collapsed ? null : <span>Docs</span>}
          </Link>
        </div>
      </div>
    </aside>
  );
}
