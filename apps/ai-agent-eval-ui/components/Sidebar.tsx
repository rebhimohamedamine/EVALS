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
  Settings,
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

  useEffect(() => {
    document.documentElement.style.setProperty(
      "--sidebar-width",
      collapsed ? "72px" : "240px",
    );
    return () => {
      document.documentElement.style.removeProperty("--sidebar-width");
    };
  }, [collapsed]);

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

  const fallbackProject = useMemo<Project>(
    () =>
      projects[0] ?? {
        id: matchedProjectId ?? "project",
        name: formatProjectLabel(matchedProjectId ?? "project"),
        isSample: false,
        logStreams: 0,
        experiments: 0,
        lastModified: "-",
        created: "-",
        owner: "Workspace",
      },
    [matchedProjectId, projects],
  );
  const currentProject =
    projects.find((project) => project.id === matchedProjectId) ?? fallbackProject;

  const projectRoot = `/dashboard/projects/${currentProject.id}`;
  const projectNav: NavItem[] = [
    { label: "Overview", icon: FolderKanban, href: `${projectRoot}/overview` },
    { label: "Logs", icon: MessageSquareText, href: `${projectRoot}/logs` },
    { label: "Dashboard", icon: LayoutDashboard, href: `${projectRoot}/dashboard` },
    { label: "Experiments", icon: Sparkles, href: `${projectRoot}/experiments` },
    { label: "Annotations", icon: LineChart, href: `${projectRoot}/annotations` },
    { label: "LLM Integrations", icon: Settings, href: `${projectRoot}/integrations` },
  ];

  return (
    <aside
      className={cn(
        "fixed left-0 top-0 z-20 hidden h-screen border-r border-gray-200 bg-slate-50/95 transition-[width] duration-200 lg:block",
        collapsed ? "w-[72px]" : "w-[240px]",
      )}
    >
      <div className="flex h-full flex-col px-3 py-4">
        <div className="px-2">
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
          <p
            className={cn(
              "mt-2 text-[11px] font-medium uppercase tracking-wide text-gray-400",
              collapsed && "sr-only",
            )}
          >
            Evaluation Platform
          </p>
        </div>

        <div className="mt-6 flex-1 space-y-5 overflow-y-auto px-1 pb-3">
          <section className="space-y-1">
            <p className={cn("px-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400", collapsed && "sr-only")}>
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
                    "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors",
                    collapsed && "justify-center px-2",
                    active
                      ? "bg-white text-gray-900 shadow-sm ring-1 ring-gray-200"
                      : "text-gray-600 hover:bg-gray-100 hover:text-gray-900",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {collapsed ? null : <span>{item.label}</span>}
                </Link>
              );
            })}
          </section>

          <section className="space-y-1">
            <p className={cn("px-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400", collapsed && "sr-only")}>
              Projects
            </p>
            <div className="rounded-lg border border-gray-200 bg-white/80 p-1">
              <Link
                href={`${projectRoot}/overview`}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-sm text-gray-800 transition-colors hover:bg-gray-100",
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
                  "mt-1 space-y-0.5 border-l border-gray-200 pl-3",
                  collapsed && "border-l-0 pl-0",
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
                        "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-sm transition-colors",
                        collapsed && "justify-center px-2",
                        active
                          ? "bg-gray-100 font-medium text-gray-900"
                          : "text-gray-600 hover:bg-gray-100 hover:text-gray-900",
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
            <p className={cn("px-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400", collapsed && "sr-only")}>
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
                    "flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
                    collapsed && "justify-center px-2",
                    active
                      ? "bg-white font-medium text-gray-900 shadow-sm ring-1 ring-gray-200"
                      : "text-gray-600 hover:bg-gray-100 hover:text-gray-900",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {collapsed ? null : <span>{item.label}</span>}
                </Link>
              );
            })}
          </section>
        </div>

        <div className="space-y-3 border-t border-gray-200 px-1 pt-4">
          <Link
            href="/dashboard/docs"
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900",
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
