"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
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
  LogOut,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  Settings,
  ShieldAlert,
  Sparkles,
} from "lucide-react";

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
};

const ACTIVE_PROJECT_STORAGE_KEY = "evals-active-project-id";

const primaryNav: NavItem[] = [
  { label: "Home", icon: Home, href: "/dashboard", exact: true },
];

const secondaryNav: NavItem[] = [
  { label: "Connectors", icon: PlugZap, href: "/dashboard/connectors" },
  { label: "Pipelines", icon: GitBranch, href: "/dashboard/pipelines" },
  { label: "Datasets", icon: Database, href: "/dashboard/datasets" },
  { label: "Prompt Studio", icon: MessageSquareText, href: "/dashboard/prompts" },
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

function projectSwitchHref(pathname: string, projectId: string) {
  const match = pathname.match(/^\/dashboard\/projects\/[^/]+(\/.*)?$/);
  const suffix = match?.[1] ?? "/test-runs";
  return `/dashboard/projects/${projectId}${suffix}`;
}

export function Sidebar() {
  const pathname = useNavigationPathname();
  const { beginNavigation } = useDashboardNavigationFeedback();
  const router = useRouter();
  const routePathname = usePathname();
  const matchedProjectId = routePathname.match(/^\/dashboard\/projects\/([^/]+)/)?.[1];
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
    // Otherwise a next sign-in on this browser (a different account) would
    // start out with this account's last-visited project id still in
    // localStorage — activeProjectId below guards against trusting an
    // unvalidated one, but there's no reason to leave it lying around.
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
    let subscribed = true;

    async function loadProjects() {
      try {
        const data = await fetchHomeProjects();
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
  }, []);

  // A stored project id can outlive the account it belonged to (a
  // previous session on this browser, or a project that was since removed
  // from the caller's own orgs) — never trust it as a fallback until it's
  // confirmed present in this caller's own (server-scoped) project list.
  useEffect(() => {
    if (!projectsLoaded || !storedProjectId) return;
    if (!projects.some((project) => project.id === storedProjectId)) {
      window.localStorage.removeItem(ACTIVE_PROJECT_STORAGE_KEY);
      setStoredProjectId(null);
    }
  }, [projectsLoaded, projects, storedProjectId]);

  useEffect(() => {
    if (!projectPickerOpen) return;

    function handlePointerDown(event: MouseEvent) {
      if (
        projectPickerRef.current &&
        !projectPickerRef.current.contains(event.target as Node)
      ) {
        setProjectPickerOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [projectPickerOpen]);

  useEffect(() => {
    setProjectPickerOpen(false);
  }, [routePathname, collapsed]);

  // storedProjectId is untrusted until it's confirmed to belong to one of
  // this caller's own projects — see the validation effect above. Before
  // projects has loaded this is indistinguishable from "no stored id",
  // which is the correct, safe default (falls through to projects[0] once
  // loaded, never to a stale foreign id).
  const activeProjectId =
    matchedProjectId ??
    (storedProjectId && projects.some((project) => project.id === storedProjectId)
      ? storedProjectId
      : null);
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
        "hidden h-screen shrink-0 border-r border-border bg-surface transition-[width] duration-200 lg:block",
        collapsed ? "w-16" : "w-[200px]",
      )}
    >
      <div className="flex h-full flex-col">
        <div className="flex h-14 items-center border-b border-border px-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-accent text-white">
              <Sparkles className="h-4 w-4" />
            </span>
              {collapsed ? null : (
                <span className="font-heading text-base font-semibold text-text-primary">Evals</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setCollapsed((value) => !value)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-tertiary hover:bg-accent-soft hover:text-text-primary"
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
            <p className={cn("px-2 text-[10.5px] font-medium uppercase tracking-[0.08em] text-text-tertiary", collapsed && "sr-only")}>
              Navigation
            </p>
            {primaryNav.map((item) => {
              const Icon = item.icon;
              const active = isActive(pathname, item);

              return (
                <Link
                  key={item.label}
                  href={item.href}
                  prefetch
                  className={cn(
                    "relative flex w-full items-center gap-2 rounded-md px-4 py-[7px] text-sm transition-colors",
                    collapsed && "justify-center px-2",
                    active
                      ? "bg-accent-soft text-text-primary before:absolute before:left-0 before:h-4 before:w-0.5 before:rounded-full before:bg-accent"
                      : "text-text-secondary hover:bg-accent-soft hover:text-text-primary",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {collapsed ? null : <span>{item.label}</span>}
                </Link>
              );
            })}
          </section>

          <section className="space-y-1">
            <p className={cn("px-2 text-[10.5px] font-medium uppercase tracking-[0.08em] text-text-tertiary", collapsed && "sr-only")}>
              Project
            </p>
            <div ref={projectPickerRef} className="relative">
              <div
                className={cn(
                  "flex w-full items-center rounded-md text-sm text-text-secondary transition-colors hover:bg-accent-soft hover:text-text-primary",
                  collapsed && "justify-center px-2 py-[7px]",
                )}
              >
                <Link
                  href={`${projectRoot}/test-runs`}
                  prefetch
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2 px-4 py-[7px]",
                    collapsed && "justify-center px-2",
                  )}
                  title={currentProject.name}
                >
                  <Folder className="h-4 w-4 shrink-0" />
                  {collapsed ? null : (
                    <span className="truncate text-left">{currentProject.name}</span>
                  )}
                </Link>
                {collapsed ? null : (
                  <button
                    type="button"
                    onClick={() => setProjectPickerOpen((open) => !open)}
                    className="mr-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-tertiary hover:bg-accent-soft hover:text-text-primary"
                    aria-expanded={projectPickerOpen}
                    aria-label="Switch project"
                  >
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 transition-transform",
                        projectPickerOpen && "rotate-180",
                      )}
                    />
                  </button>
                )}
              </div>

              {projectPickerOpen && !collapsed ? (
                <div className="absolute left-2 right-2 z-30 mt-1 max-h-52 overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg">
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
                            window.localStorage.setItem(
                              ACTIVE_PROJECT_STORAGE_KEY,
                              project.id,
                            );
                            setStoredProjectId(project.id);
                            setProjectPickerOpen(false);
                            const href = projectSwitchHref(routePathname, project.id);
                            beginNavigation(href);
                            router.push(href);
                          }}
                          className={cn(
                            "flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent-soft",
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

              <div
                className={cn(
                  "mt-1 space-y-0.5 border-l border-border",
                  collapsed ? "pl-0" : "ml-5 pl-2",
                )}
              >
                {projectNav.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(pathname, item);

                  return (
                    <Link
                      key={item.label}
                      href={item.href}
                      prefetch
                      className={cn(
                        "relative flex w-full items-center gap-2 rounded-md py-[7px] text-sm transition-colors",
                        collapsed ? "justify-center px-2" : "px-3",
                        active
                          ? "bg-accent-soft text-text-primary before:absolute before:-left-2 before:h-4 before:w-0.5 before:rounded-full before:bg-accent"
                          : "text-text-secondary hover:bg-accent-soft hover:text-text-primary",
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
            <p className={cn("px-2 text-[10.5px] font-medium uppercase tracking-[0.08em] text-text-tertiary", collapsed && "sr-only")}>
              Resources
            </p>
            {secondaryNav.map((item) => {
              const Icon = item.icon;
              const active = isActive(pathname, item);

              return (
                <Link
                  key={item.label}
                  href={item.href}
                  prefetch
                  className={cn(
                    "relative flex w-full items-center gap-2 rounded-md px-4 py-[7px] text-sm transition-colors",
                    collapsed && "justify-center px-2",
                    active
                      ? "bg-accent-soft text-text-primary before:absolute before:left-0 before:h-4 before:w-0.5 before:rounded-full before:bg-accent"
                      : "text-text-secondary hover:bg-accent-soft hover:text-text-primary",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {collapsed ? null : <span>{item.label}</span>}
                </Link>
              );
            })}
          </section>
        </div>

        <div className="space-y-3 border-t border-border px-2 py-3">
          <Link
            href="/dashboard/settings"
            prefetch
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-4 py-[7px] text-sm text-text-secondary transition-colors hover:bg-accent-soft hover:text-text-primary",
              collapsed && "justify-center px-2",
            )}
            title="Settings"
          >
            <Settings className="h-4 w-4" />
            {collapsed ? null : <span>Settings</span>}
          </Link>

          <Link
            href="/dashboard/docs"
            prefetch
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-4 py-[7px] text-sm text-text-secondary transition-colors hover:bg-accent-soft hover:text-text-primary",
              collapsed && "justify-center px-2",
            )}
            title="Docs"
          >
            <BookOpen className="h-4 w-4" />
            {collapsed ? null : <span>Docs</span>}
          </Link>

          {session?.user ? (
            <div className={cn("flex items-center gap-2 px-4", collapsed && "flex-col px-0")}>
              {collapsed ? null : (
                <span
                  className="min-w-0 flex-1 truncate text-[12.5px] text-text-secondary"
                  title={session.user.email}
                >
                  {session.user.email}
                </span>
              )}
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-tertiary hover:bg-accent-soft hover:text-text-primary"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
