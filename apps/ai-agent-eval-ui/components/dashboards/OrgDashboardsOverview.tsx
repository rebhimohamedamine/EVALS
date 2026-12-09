"use client";

import { type FormEvent, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LayoutDashboard, Plus, X } from "lucide-react";

import { createDashboardRecord } from "@/lib/api/dashboard-records";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DashboardRecord } from "@/types/dashboard-record";
import type { Project } from "@/types/project";

type OrgDashboardsOverviewProps = {
  projects: Project[];
  initialDashboards: DashboardRecord[];
  loadError: string | null;
};

function formatTimestamp(iso: string) {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return "Unknown";
  }

  return parsed.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function projectIdsFor(dashboard: DashboardRecord) {
  const fromWidgets = dashboard.widgets.flatMap((widget) => widget.projectIds);
  return Array.from(new Set([dashboard.projectId, ...fromWidgets].filter(Boolean)));
}

export function OrgDashboardsOverview({
  projects,
  initialDashboards,
  loadError,
}: OrgDashboardsOverviewProps) {
  const router = useRouter();
  const [dashboards, setDashboards] = useState(initialDashboards);
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const projectNameById = useMemo(
    () => new Map(projects.map((project) => [project.id, project.name])),
    [projects],
  );

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return dashboards;
    return dashboards.filter((dashboard) => dashboard.name.toLowerCase().includes(query));
  }, [dashboards, search]);

  function builderHref(dashboard: DashboardRecord) {
    return `/dashboard/projects/${encodeURIComponent(dashboard.projectId)}/dashboard/${encodeURIComponent(dashboard.id)}`;
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || !projectId || creating) return;

    setCreating(true);
    setCreateError(null);

    try {
      const dashboard = await createDashboardRecord({ projectId, name: trimmed });
      setDashboards((current) => [dashboard, ...current]);
      setName("");
      setShowCreate(false);
      router.push(builderHref(dashboard));
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Failed to create dashboard");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-4 px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-950">Dashboard</h1>
          <p className="mt-1 text-sm text-gray-500">
            Cross-project view of agents, metrics, and costs. Open a project for logs, test runs,
            and the rest.
          </p>
        </div>
        {projects.length > 0 ? (
          <Button
            className="h-9 gap-1.5 px-3 text-[13px]"
            onClick={() => {
              setCreateError(null);
              setShowCreate(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Create dashboard
          </Button>
        ) : null}
      </div>

      {projects.length > 0 ? (
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by name"
          className="h-9 max-w-sm"
        />
      ) : null}

      {loadError ? (
        <article className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <p className="font-semibold">Unable to load dashboards.</p>
          <p className="mt-1">{loadError}</p>
        </article>
      ) : projects.length === 0 ? (
        <EmptyState
          title="Create a project first"
          description="Dashboards live in an organization project. Add a project, then come back to build a cross-project view."
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No dashboards yet"
          description="Create a dashboard, then add widgets that pull metrics from one or many projects."
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-gray-200/80 bg-white">
          <Table>
            <TableHeader>
              <TableRow className="h-10 hover:bg-white">
                <TableHead className="h-10 px-4">Name</TableHead>
                <TableHead className="h-10 px-4">Projects</TableHead>
                <TableHead className="h-10 px-4">Last modified</TableHead>
                <TableHead className="h-10 px-4">Owner</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((dashboard) => {
                const ids = projectIdsFor(dashboard);
                const labels = ids.map((id) => projectNameById.get(id) ?? id).join(", ");
                return (
                  <TableRow key={dashboard.id}>
                    <TableCell className="font-medium text-gray-900">
                      <Link href={builderHref(dashboard)} className="flex items-center gap-2 hover:text-[#1F4B4A]">
                        <LayoutDashboard className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                        {dashboard.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-[13px] text-gray-600">{labels}</TableCell>
                    <TableCell className="text-xs text-gray-400">
                      {formatTimestamp(dashboard.updatedAt)}
                    </TableCell>
                    <TableCell className="text-[13px] text-gray-600">{dashboard.owner}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {showCreate ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-gray-950/30 px-4 pt-24 backdrop-blur-sm">
          <form
            className="w-full max-w-md rounded-lg border border-gray-200 bg-white p-5 shadow-xl"
            onSubmit={handleCreate}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-gray-950">Create dashboard</h2>
                <p className="mt-1 text-sm text-gray-500">
                  Widgets can include metrics from any project in this organization.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label="Close"
                onClick={() => setShowCreate(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            {createError ? (
              <p className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {createError}
              </p>
            ) : null}

            <label className="mb-2 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
              Name
            </label>
            <Input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Dashboard name"
              className="h-9"
            />

            <label className="mb-2 mt-4 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
              Home project
            </label>
            <select
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              className="h-9 w-full rounded-md border border-gray-300 bg-white px-3 text-[13px] text-gray-900"
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-[12px] text-gray-500">
              Used as the dashboard&apos;s owner. Add other projects when you place widgets.
            </p>

            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="outline" className="h-8 px-3 text-[13px]" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                className="h-8 px-3 text-[13px]"
                disabled={creating || name.trim().length === 0 || !projectId}
              >
                {creating ? "Creating..." : "Create dashboard"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
