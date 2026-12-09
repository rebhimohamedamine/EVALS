"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BookOpen,
  ChevronDown,
  Database,
  FlaskConical,
  Folder,
  FolderKanban,
  GitBranch,
  Home,
  LayoutDashboard,
  LayoutGrid,
  LineChart,
  ListChecks,
  LogOut,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  Rocket,
  ScrollText,
  Settings,
  ShieldAlert,
  UserRound,
} from "lucide-react";

import { EvalsMark } from "@/components/brand/EvalsMark";
import { fetchHomeProjects } from "@/lib/api/dashboard";
import { getMe, logout, type CurrentSession } from "@/lib/api/auth";
import { useNavigationPathname, useDashboardNavigationFeedback } from "@/components/progress/DashboardNavigationFeedback";
import { cn } from "@/lib/utils";
import { Project } from "@/types/project";

type NavItem = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  href: string;
  exact?: boolean;
  aliases?: string[];
};

type NavSection = {
  label?: string;
  items: NavItem[];
};

const ACTIVE_PROJECT_STORAGE_KEY = "evals-active-project-id";
const ACTIVE_ORG_STORAGE_KEY = "evals-active-org-id";

const orgSections: NavSection[] = [
  {
    items: [
      { label: "Projects", icon: FolderKanban, href: "/dashboard", exact: true },
      { label: "Dashboard", icon: LayoutDashboard, href: "/dashboard/dashboards" },
    ],
  },
];

function isActive(pathname: string, item: NavItem) {
  const path = item.href.split("?")[0] ?? item.href;
  const candidates = [path, ...(item.aliases ?? [])];

  if (item.exact) {
    return candidates.some((candidate) => pathname === candidate);
  }

  return candidates.some((candidate) => pathname === candidate || pathname.startsWith(`${candidate}/`));
}

function projectSwitchHref(pathname: string, projectId: string) {
  const match = pathname.match(/^\/dashboard\/projects\/[^/]+(\/.*)?$/);
  const suffix = match?.[1] ?? "/overview";
  return `/dashboard/projects/${projectId}${suffix}`;
}

function projectSections(projectRoot: string): NavSection[] {
  return [
    {
      items: [
        {
          label: "Home",
          icon: Home,
          href: `${projectRoot}/overview`,
          exact: true,
          aliases: [projectRoot],
        },
        {
          label: "Setup",
          icon: Rocket,
          href: `${projectRoot}/setup`,
        },
      ],
    },
    {
      label: "Observability",
      items: [
        { label: "Logs", icon: ScrollText, href: `${projectRoot}/observability/all-traces` },
        { label: "Dashboards", icon: LayoutDashboard, href: `${projectRoot}/dashboard` },
        { label: "Diagnostics", icon: Activity, href: `${projectRoot}/diagnostics` },
      ],
    },
    {
      label: "Development",
      items: [
        { label: "Prompt Studio", icon: MessageSquareText, href: `${projectRoot}/prompts` },
        { label: "Connectors", icon: PlugZap, href: `${projectRoot}/connectors` },
        { label: "Pipelines", icon: GitBranch, href: `${projectRoot}/pipelines` },
      ],
    },
    {
      label: "Evaluation",
      items: [
        { label: "Test Runs", icon: ListChecks, href: `${projectRoot}/test-runs` },
        { label: "Datasets", icon: Database, href: `${projectRoot}/datasets` },
        { label: "Experiments", icon: FlaskConical, href: `${projectRoot}/experiments` },
        { label: "Metrics", icon: LineChart, href: `${projectRoot}/metrics` },
        { label: "Annotations", icon: UserRound, href: `${projectRoot}/annotations` },
        { label: "Red Team", icon: ShieldAlert, href: `${projectRoot}/red-team` },
      ],
    },
  ];
}

function NavLink({
  item,
  pathname,
  collapsed,
}: {
  item: NavItem;
  pathname: string;
  collapsed: boolean;
}) {
  const Icon = item.icon;
  const active = isActive(pathname, item);

  return (
    <Link
      href={item.href}
      title={item.label}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-md px-2.5 py-[7px] text-[13px] transition-colors",
        collapsed && "justify-center px-2",
        active
          ? "bg-accent-soft font-medium text-accent"
          : "text-text-secondary hover:bg-black/[0.04] hover:text-text-primary",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      {collapsed ? null : <span className="truncate">{item.label}</span>}
    </Link>
  );
}

function SectionList({
  sections,
  pathname,
  collapsed,
}: {
  sections: NavSection[];
  pathname: string;
  collapsed: boolean;
}) {
  return (
    <div className="space-y-4">
      {sections.map((section) => (
        <section key={section.label ?? section.items.map((item) => item.label).join("-")} className="space-y-0.5">
          {section.label && !collapsed ? (
            <p className="px-2.5 pb-1 pt-1 text-[11px] font-medium uppercase tracking-[0.08em] text-text-tertiary">
              {section.label}
            </p>
          ) : null}
          {section.items.map((item) => (
            <NavLink key={item.label} item={item} pathname={pathname} collapsed={collapsed} />
          ))}
        </section>
      ))}
    </div>
  );
}

export function Sidebar() {
  const pathname = useNavigationPathname();
  const { beginNavigation } = useDashboardNavigationFeedback();
  const router = useRouter();
  const routePathname = usePathname();
  const matchedProjectId = routePathname.match(/^\/dashboard\/projects\/([^/]+)/)?.[1];
  const inProject = Boolean(matchedProjectId);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [storedProjectId, setStoredProjectId] = useState<string | null>(null);
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const projectPickerRef = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<CurrentSession | null>(null);

  useEffect(() => {
    setStoredProjectId(window.localStorage.getItem(ACTIVE_PROJECT_STORAGE_KEY));
  }, []);

  useEffect(() => {
    let subscribed = true;

    getMe()
      .then((result) => {
        if (subscribed) setSession(result);
      })
      .catch(() => {
        if (subscribed) setSession(null);
      });

    return () => {
      subscribed = false;
    };
  }, []);

  async function handleLogout() {
    window.localStorage.removeItem(ACTIVE_PROJECT_STORAGE_KEY);
    await logout();
    setSession(null);
    router.push("/login");
    router.refresh();
  }

  useEffect(() => {
    if (!matchedProjectId) return;
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, matchedProjectId);
    setStoredProjectId(matchedProjectId);
  }, [matchedProjectId]);

  useEffect(() => {
    // Defer projects fetch until the switcher needs it. The home page already
    // loads org-scoped projects — mounting both caused 2–4× /dashboard/api/projects.
    if (!inProject && !projectPickerOpen) return;

    let subscribed = true;

    async function loadProjects() {
      try {
        const orgId = window.localStorage.getItem(ACTIVE_ORG_STORAGE_KEY)?.trim() || undefined;
        const data = await fetchHomeProjects({ orgId, lookback: "30d" });
        if (subscribed) {
          setProjects(data);
          setProjectsLoaded(true);
        }
      } catch {
        if (subscribed) {
          setProjects([]);
          setProjectsLoaded(true);
        }
      }
    }

    void loadProjects();

    return () => {
      subscribed = false;
    };
  }, [inProject, projectPickerOpen]);

  useEffect(() => {
    if (!projectsLoaded || !storedProjectId || projects.length === 0) return;
    if (!projects.some((project) => project.id === storedProjectId)) {
      window.localStorage.removeItem(ACTIVE_PROJECT_STORAGE_KEY);
      setStoredProjectId(null);
    }
  }, [projectsLoaded, projects, storedProjectId]);

  useEffect(() => {
    if (!projectPickerOpen) return;

    function handlePointerDown(event: MouseEvent) {
      if (projectPickerRef.current && !projectPickerRef.current.contains(event.target as Node)) {
        setProjectPickerOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [projectPickerOpen]);

  useEffect(() => {
    setProjectPickerOpen(false);
  }, [routePathname, collapsed]);

  const currentProject =
    projects.find((project) => project.id === matchedProjectId) ??
    (matchedProjectId
      ? {
          id: matchedProjectId,
          name: matchedProjectId,
          isSample: false,
          logStreams: 0,
          experiments: 0,
          lastModified: "-",
          created: "-",
          owner: "Workspace",
        }
      : null);

  const projectRoot = currentProject ? `/dashboard/projects/${currentProject.id}` : "";
  const sections = inProject && currentProject ? projectSections(projectRoot) : orgSections;

  return (
    <aside
      className={cn(
        "hidden h-screen shrink-0 border-r border-border bg-[#F7F7F8] transition-[width] duration-200 lg:block",
        collapsed ? "w-16" : "w-[232px]",
      )}
    >
      <div className="flex h-full flex-col">
        <div className="border-b border-border px-3 py-3">
          {inProject && currentProject ? (
            <div ref={projectPickerRef} className="relative">
              <button
                type="button"
                onClick={() => setProjectPickerOpen((open) => !open)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-black/[0.04]",
                  collapsed && "justify-center px-0",
                )}
                aria-expanded={projectPickerOpen}
                aria-label="Switch project"
                title={currentProject.name}
              >
                <EvalsMark />
                {collapsed ? null : (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11px] leading-none text-text-tertiary">Project</span>
                      <span className="mt-0.5 block truncate text-[13px] font-medium text-text-primary">
                        {currentProject.name}
                      </span>
                    </span>
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 shrink-0 text-text-tertiary transition-transform",
                        projectPickerOpen && "rotate-180",
                      )}
                    />
                  </>
                )}
              </button>

              {projectPickerOpen && !collapsed ? (
                <div className="absolute left-0 right-0 z-30 mt-1 max-h-52 overflow-auto rounded-lg border border-border bg-white py-1 shadow-lg">
                  {projects.length === 0 ? (
                    <p className="px-3 py-2 text-sm text-text-secondary">No projects available</p>
                  ) : (
                    projects.map((project) => {
                      const isCurrent = project.id === currentProject.id;

                      return (
                        <button
                          key={project.id}
                          type="button"
                          onClick={() => {
                            window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, project.id);
                            setStoredProjectId(project.id);
                            setProjectPickerOpen(false);
                            const href = projectSwitchHref(routePathname, project.id);
                            beginNavigation(href);
                            router.push(href);
                          }}
                          className={cn(
                            "flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-black/[0.04]",
                            isCurrent ? "bg-accent-soft font-medium text-text-primary" : "text-text-secondary",
                          )}
                        >
                          <Folder className="h-3.5 w-3.5 shrink-0 text-text-tertiary" />
                          <span className="truncate">{project.name}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex items-center gap-2 px-1">
              <EvalsMark />
              {collapsed ? null : (
                <span className="font-heading text-base font-semibold text-text-primary">Evals</span>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-3">
          <SectionList sections={sections} pathname={pathname} collapsed={collapsed} />
        </div>

        <div className="space-y-0.5 border-t border-border px-2 py-3">
          {inProject ? (
            <NavLink
              item={{ label: "Workspace", icon: LayoutGrid, href: "/dashboard", exact: true }}
              pathname={pathname}
              collapsed={collapsed}
            />
          ) : null}
          <NavLink
            item={{ label: "Configuration", icon: Settings, href: "/dashboard/configuration" }}
            pathname={pathname}
            collapsed={collapsed}
          />
          <NavLink
            item={{ label: "Docs", icon: BookOpen, href: "/dashboard/docs" }}
            pathname={pathname}
            collapsed={collapsed}
          />

          <div className={cn("flex items-center justify-between gap-1 px-1 pt-2", collapsed && "flex-col")}>
            <button
              type="button"
              onClick={() => setCollapsed((value) => !value)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-tertiary hover:bg-black/[0.04] hover:text-text-primary"
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
            {session?.user ? (
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-tertiary hover:bg-black/[0.04] hover:text-text-primary"
                title={session.user.email}
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </aside>
  );
}
