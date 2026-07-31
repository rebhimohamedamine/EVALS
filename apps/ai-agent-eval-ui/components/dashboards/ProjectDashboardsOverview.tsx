"use client";

import { type FormEvent, useState } from "react";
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

type ProjectDashboardsOverviewProps = {
  projectId: string;
  projectName: string;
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

export function ProjectDashboardsOverview({
  projectId,
  projectName,
  initialDashboards,
  loadError,
}: ProjectDashboardsOverviewProps) {
  const router = useRouter();
  const [dashboards, setDashboards] = useState(initialDashboards);
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  function openCreate() {
    setCreateError(null);
    setShowCreate(true);
  }

  function builderHref(dashboardId: string) {
    return `/dashboard/projects/${encodeURIComponent(projectId)}/dashboard/${encodeURIComponent(dashboardId)}`;
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || creating) {
      return;
    }

    setCreating(true);
    setCreateError(null);

    try {
      const dashboard = await createDashboardRecord({ projectId, name: trimmed });
      setDashboards((current) => [dashboard, ...current]);
      setName("");
      setShowCreate(false);
      router.push(builderHref(dashboard.id));
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Failed to create dashboard");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-950">Dashboards</h1>
          <p className="mt-1 text-sm text-gray-500">
            Create, manage, and share dashboards across your projects.
          </p>
        </div>
        {dashboards.length > 0 ? (
          <Button className="h-9 gap-1.5 px-3 text-[13px]" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Create dashboard
          </Button>
        ) : null}
      </div>

      {loadError ? (
        <article className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <p className="font-semibold">Unable to load dashboards.</p>
          <p className="mt-1">{loadError}</p>
        </article>
      ) : dashboards.length === 0 ? (
        <EmptyState
          title="No dashboards yet"
          description="Create your first dashboard to visualize traces, metrics, and evaluation results for this project."
          actions={
            <Button className="h-9 gap-1.5 px-3 text-[13px]" onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Create dashboard
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-gray-200/80 bg-white">
          <Table>
            <TableHeader>
              <TableRow className="h-10 hover:bg-white">
                <TableHead className="h-10 px-4">Dashboard name</TableHead>
                <TableHead className="h-10 px-4">Last modified</TableHead>
                <TableHead className="h-10 px-4">Project used</TableHead>
                <TableHead className="h-10 px-4">Owner</TableHead>
                <TableHead className="h-10 px-4">Created at</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dashboards.map((dashboard) => (
                <TableRow key={dashboard.id}>
                  <TableCell className="font-medium text-gray-900">
                    <Link
                      href={builderHref(dashboard.id)}
                      className="flex items-center gap-2 hover:text-[#534AB7]"
                    >
                      <LayoutDashboard className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                      {dashboard.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-xs text-gray-400">
                    {formatTimestamp(dashboard.updatedAt)}
                  </TableCell>
                  <TableCell className="text-[13px] text-gray-600">{projectName}</TableCell>
                  <TableCell className="text-[13px] text-gray-600">{dashboard.owner}</TableCell>
                  <TableCell className="text-xs text-gray-400">
                    {formatTimestamp(dashboard.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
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
                <h2 className="text-base font-semibold text-gray-950">New dashboard</h2>
                <p className="mt-1 text-sm text-gray-500">Dashboards are created for {projectName}.</p>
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
              Dashboard name
            </label>
            <Input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Latency overview"
              className="h-9"
            />

            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-8 px-3 text-[13px]"
                onClick={() => setShowCreate(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="h-8 px-3 text-[13px]"
                disabled={creating || name.trim().length === 0}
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
