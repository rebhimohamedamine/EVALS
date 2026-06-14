"use client";

import { useEffect, useMemo, useState } from "react";

import { Header } from "@/components/Header";
import { useProgressJobs } from "@/components/progress/ProgressJobsProvider";
import { ProjectsTable } from "@/components/ProjectsTable";
import { fetchHomeProjects } from "@/lib/api/dashboard";
import { Project } from "@/types/project";

export default function DashboardPage() {
  const { failOperation, finishOperation, startOperation } =
    useProgressJobs();
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<"all" | "bookmarked">("all");
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let subscribed = true;

    async function loadProjects() {
      const operationId = startOperation({
        title: "Loading projects",
        label: "Projects",
      });
      setLoading(true);
      setError(null);

      try {
        const data = await fetchHomeProjects();
        if (!subscribed) {
          finishOperation(operationId);
          return;
        }

        setProjects(data);
        finishOperation(operationId);
      } catch (loadError) {
        if (!subscribed) {
          finishOperation(operationId);
          return;
        }

        const message = loadError instanceof Error ? loadError.message : "Failed to load projects";
        setError(message);
        failOperation(operationId, "Projects could not be loaded.");
      } finally {
        if (subscribed) {
          setLoading(false);
        }
      }
    }

    void loadProjects();

    return () => {
      subscribed = false;
    };
  }, [failOperation, finishOperation, startOperation]);

  const bookmarkedProjectIds = useMemo(
    () => new Set(projects.slice(0, 3).map((project) => project.id)),
    [projects],
  );

  const filteredProjects = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return projects.filter((project) => {
      const matchesTab = activeTab === "all" || bookmarkedProjectIds.has(project.id);

      const matchesSearch =
        query.length === 0 ||
        project.name.toLowerCase().includes(query) ||
        project.owner.toLowerCase().includes(query);

      return matchesTab && matchesSearch;
    });
  }, [activeTab, bookmarkedProjectIds, projects, searchQuery]);

  return (
    <>
      <Header
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
      />

      <section className="px-4 py-6 sm:px-6 lg:px-8">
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
          />
        )}
      </section>
    </>
  );
}
