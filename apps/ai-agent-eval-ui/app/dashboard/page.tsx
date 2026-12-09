"use client";

import type { FormEvent } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";

import { Header } from "@/components/Header";
import { useProgressJobs } from "@/components/progress/ProgressJobsProvider";
import { ProjectsTable } from "@/components/ProjectsTable";
import { IntegratorCredentialsReveal } from "@/components/setup/IntegratorCredentialsReveal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listMyOrganizations, type Organization } from "@/lib/api/auth";
import {
  createDashboardProject,
  fetchHomeProjects,
  updateDashboardProjectBookmark,
} from "@/lib/api/dashboard";
import { Project } from "@/types/project";

const ACTIVE_ORG_STORAGE_KEY = "evals-active-org-id";

export default function DashboardPage() {
  const router = useRouter();
  const { failOperation, finishOperation, startOperation } =
    useProgressJobs();
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<"all" | "bookmarked">("all");
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [creatingProject, setCreatingProject] = useState(false);
  const [freshProjectKey, setFreshProjectKey] = useState<{
    projectId: string;
    apiKey: string;
  } | null>(null);
  const [bookmarkingProjectIds, setBookmarkingProjectIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(null);

  useEffect(() => {
    let subscribed = true;

    async function loadOrganizations() {
      try {
        const orgs = await listMyOrganizations();
        if (!subscribed) return;
        setOrganizations(orgs);

        const stored = window.localStorage.getItem(ACTIVE_ORG_STORAGE_KEY);
        const initial = orgs.find((org) => org.id === stored)?.id ?? orgs[0]?.id ?? null;
        setActiveOrgIdState(initial);
      } catch {
        if (subscribed) setOrganizations([]);
      }
    }

    void loadOrganizations();
    return () => {
      subscribed = false;
    };
  }, []);

  function setActiveOrgId(orgId: string) {
    setActiveOrgIdState(orgId);
    window.localStorage.setItem(ACTIVE_ORG_STORAGE_KEY, orgId);
  }

  const loadProjects = useCallback(
    async (subscribed: () => boolean) => {
      const operationId = startOperation({
        title: "Loading projects",
        label: "Projects",
      });
      setLoading(true);
      setError(null);

      try {
        const data = await fetchHomeProjects({ orgId: activeOrgId ?? undefined });
        if (!subscribed()) {
          finishOperation(operationId);
          return;
        }

        setProjects(data);
        finishOperation(operationId);
      } catch (loadError) {
        if (!subscribed()) {
          finishOperation(operationId);
          return;
        }

        const message = loadError instanceof Error ? loadError.message : "Failed to load projects";
        setError(message);
        failOperation(operationId, "Projects could not be loaded.");
      } finally {
        if (subscribed()) {
          setLoading(false);
        }
      }
    },
    [activeOrgId, failOperation, finishOperation, startOperation],
  );

  useEffect(() => {
    let subscribed = true;

    void loadProjects(() => subscribed);

    return () => {
      subscribed = false;
    };
  }, [loadProjects]);

  const filteredProjects = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return projects.filter((project) => {
      const matchesTab = activeTab === "all" || (project.bookmarked ?? false);

      const matchesSearch =
        query.length === 0 ||
        project.name.toLowerCase().includes(query) ||
        project.owner.toLowerCase().includes(query);

      return matchesTab && matchesSearch;
    });
  }, [activeTab, projects, searchQuery]);

  async function handleCreateProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newProjectName.trim();
    if (!name || creatingProject) {
      return;
    }

    const operationId = startOperation({
      title: "Creating project",
      label: name,
    });
    setCreatingProject(true);
    setActionError(null);

    try {
      const saved = await createDashboardProject({ name, orgId: activeOrgId ?? undefined });
      const project: Project = {
        id: saved.projectId,
        name: saved.name,
        isSample: false,
        logStreams: 0,
        experiments: 0,
        lastModified: "Just now",
        created: "Just now",
        owner: saved.owner ?? "—",
        bookmarked: saved.bookmarked,
      };

      setProjects((current) => [
        project,
        ...current.filter((item) => item.id !== project.id),
      ]);
      setNewProjectName("");
      setShowNewProject(false);
      window.localStorage.setItem("evals-active-project-id", project.id);
      finishOperation(operationId);

      if (saved.apiKey) {
        setFreshProjectKey({ projectId: saved.projectId, apiKey: saved.apiKey });
        return;
      }

      router.push(`/dashboard/projects/${project.id}`);
    } catch (createError) {
      const message =
        createError instanceof Error ? createError.message : "Failed to create project";
      setActionError(message);
      failOperation(operationId, "Project could not be created.");
    } finally {
      setCreatingProject(false);
    }
  }

  async function handleToggleBookmark(project: Project) {
    const nextBookmarked = !(project.bookmarked ?? false);
    setActionError(null);
    setBookmarkingProjectIds((current) => new Set(current).add(project.id));
    setProjects((current) =>
      current.map((item) =>
        item.id === project.id ? { ...item, bookmarked: nextBookmarked } : item,
      ),
    );

    try {
      const saved = await updateDashboardProjectBookmark(project.id, nextBookmarked);
      setProjects((current) =>
        current.map((item) =>
          item.id === project.id ? { ...item, bookmarked: saved.bookmarked } : item,
        ),
      );
    } catch (bookmarkError) {
      setProjects((current) =>
        current.map((item) =>
          item.id === project.id ? { ...item, bookmarked: project.bookmarked } : item,
        ),
      );
      const message =
        bookmarkError instanceof Error ? bookmarkError.message : "Failed to update bookmark";
      setActionError(message);
    } finally {
      setBookmarkingProjectIds((current) => {
        const next = new Set(current);
        next.delete(project.id);
        return next;
      });
    }
  }

  return (
    <>
      <Header
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onNewProject={() => {
          setActionError(null);
          setShowNewProject(true);
        }}
        organizations={organizations}
        activeOrgId={activeOrgId}
        onOrgChange={setActiveOrgId}
      />

      <section className="px-4 py-6 sm:px-6 lg:px-8">
        <h1 className="mb-4 text-xl font-semibold text-gray-950">Projects</h1>
        {actionError ? (
          <article className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {actionError}
          </article>
        ) : null}

        {error ? (
          <article className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <p className="font-semibold">Unable to load projects.</p>
            <p className="mt-1">{error}</p>
          </article>
        ) : (
          <ProjectsTable
            projects={filteredProjects}
            loading={loading}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            onToggleBookmark={handleToggleBookmark}
            bookmarkingProjectIds={bookmarkingProjectIds}
          />
        )}
      </section>

      {showNewProject ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-gray-950/30 px-4 pt-24 backdrop-blur-sm">
          <form
            className="w-full max-w-md rounded-lg border border-gray-200 bg-white p-5 shadow-xl"
            onSubmit={handleCreateProject}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-gray-950">New project</h2>
                <p className="mt-1 text-sm text-gray-500">Create a workspace for traces and evals.</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label="Close"
                onClick={() => setShowNewProject(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <label className="mb-2 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
              Project name
            </label>
            <Input
              autoFocus
              value={newProjectName}
              onChange={(event) => setNewProjectName(event.target.value)}
              placeholder="Production agent"
              className="h-9"
            />

            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-8 px-3 text-[13px]"
                onClick={() => setShowNewProject(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="h-8 bg-[#1F4B4A] px-3 text-[13px] text-white hover:bg-[#193F3E]"
                disabled={creatingProject || newProjectName.trim().length === 0}
              >
                {creatingProject ? "Creating..." : "Create project"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {freshProjectKey ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-gray-950/30 px-4 pt-16 backdrop-blur-sm">
          <div className="w-full max-w-xl rounded-lg border border-gray-200 bg-white p-5 shadow-xl">
            <h2 className="mb-1 text-base font-semibold text-gray-950">Project created</h2>
            <p className="mb-4 text-sm text-gray-500">
              Copy the integrator credentials for{" "}
              <span className="font-medium text-gray-800">{freshProjectKey.projectId}</span> before
              opening the project.
            </p>
            <IntegratorCredentialsReveal
              apiKey={freshProjectKey.apiKey}
              projectId={freshProjectKey.projectId}
              title="Project API key"
              description="Shown once. Paste into your agent .env as EVAL_API_KEY / EVAL_PROJECT_ID."
              dismissLabel="Open project"
              onDismiss={() => {
                const projectId = freshProjectKey.projectId;
                setFreshProjectKey(null);
                router.push(`/dashboard/projects/${projectId}`);
              }}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
