"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, GitCompareArrows, GitCommitHorizontal } from "lucide-react";

import { ComparisonWorkspace } from "@/components/experiments/ComparisonWorkspace";
import { ExperimentCatalog } from "@/components/experiments/ExperimentCatalog";
import { formatExperimentDate } from "@/components/experiments/experiment-utils";
import { NewComparisonPanel } from "@/components/experiments/NewComparisonPanel";
import { useProgressJobs } from "@/components/progress/ProgressJobsProvider";
import {
  fetchExperimentWorkspace,
  startExperimentRun,
} from "@/lib/api/repository-experiments";
import { cn } from "@/lib/utils";
import type { ExperimentWorkspaceData } from "@/types/repository-experiments";

type WorkspaceTab = "experiments" | "compare";

const RUN_POLL_INTERVAL_MS = 3000;

export function RepositoryExperimentsWorkspace({
  data: initialData,
  projectId,
}: {
  data: ExperimentWorkspaceData;
  projectId: string;
}) {
  const { startOperation, finishOperation, failOperation } = useProgressJobs();
  const [data, setData] = useState(initialData);
  const initialRun = data.runs.find((run) => run.comparison) ?? data.runs[0];
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(initialRun ? "compare" : "experiments");
  const [selectedRunId, setSelectedRunId] = useState(initialRun?.id ?? "");
  const [panelOpen, setPanelOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const selectedRun = data.runs.find((run) => run.id === selectedRunId) ?? data.runs[0];
  const selectedExperiment = data.experiments.find(
    (experiment) => experiment.id === selectedRun?.experimentId,
  );
  const projectName = data.repository?.name ?? projectId;

  const refreshData = useCallback(async () => {
    const next = await fetchExperimentWorkspace(projectId);
    setData(next);
    return next;
  }, [projectId]);

  const hasActiveRun = data.runs.some(
    (run) => run.status === "queued" || run.status === "running",
  );

  // Runs execute server-side for minutes; poll until every run is terminal.
  useEffect(() => {
    if (!hasActiveRun) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const poll = async () => {
      const next = await fetchExperimentWorkspace(projectId);
      if (cancelled) return;
      if (!next.error) setData(next);
      timer = setTimeout(poll, RUN_POLL_INTERVAL_MS);
    };
    timer = setTimeout(poll, RUN_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [hasActiveRun, projectId]);

  function openComparison(runId: string) {
    setSelectedRunId(runId);
    setActiveTab("compare");
  }

  async function handleStartComparison(input: {
    experimentId: string;
    before: string;
    after: string;
    metrics: string[];
  }) {
    const operationId = startOperation({
      title: "Setting up worktrees…",
      label: "Git comparison",
      detail: `${input.before} → ${input.after}`,
      dedupeKey: `git-comparison-${projectId}`,
    });

    setSubmitting(true);
    try {
      await startExperimentRun(projectId, input.experimentId, {
        before: input.before,
        after: input.after,
      });
      const refreshed = await refreshData();
      const latestRun = refreshed.runs[0];
      if (latestRun) {
        setSelectedRunId(latestRun.id);
      }
      setActiveTab("compare");
      setPanelOpen(false);
      finishOperation(operationId);
    } catch (error) {
      failOperation(
        operationId,
        error instanceof Error ? error.message : "Comparison failed to start",
      );
      throw error;
    } finally {
      setSubmitting(false);
    }
  }

  if (data.error) {
    return (
      <section className="border-y border-red-200 bg-red-50 px-6 py-8">
        <div className="flex gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          <div>
            <h1 className="font-semibold text-red-900">Experiments could not be loaded</h1>
            <p className="mt-1 text-sm leading-6 text-red-700">{data.error}</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="min-h-[calc(100vh-5rem)] w-full min-w-0 bg-white">
      <header className="border-b border-gray-200 px-5 pt-5">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium text-gray-500">{projectName}</span>
          <span className="text-gray-300">/</span>
          <span className="font-semibold text-gray-950">Experiments</span>
        </div>
        <nav className="mt-5 flex gap-6">
          {(["experiments", "compare"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={cn(
                "border-b-2 px-1 pb-3 text-[13px] font-medium capitalize",
                activeTab === tab
                  ? "border-[#1F4B4A] text-gray-950"
                  : "border-transparent text-gray-500 hover:text-gray-900",
              )}
            >
              {tab}
            </button>
          ))}
        </nav>
      </header>

      {activeTab === "experiments" ? (
        <>
          <section className="flex flex-col justify-between gap-4 px-5 py-6 sm:flex-row sm:items-end">
            <div>
              <h1 className="text-base font-medium text-gray-950">Repository experiments</h1>
              <p className="mt-1 text-[13px] text-gray-500">
                Git comparisons registered for this project.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="rounded-full bg-gray-100 px-3 py-1 text-[13px] font-medium text-gray-600">
                {data.experiments.length} experiment{data.experiments.length === 1 ? "" : "s"}
              </span>
              <button
                type="button"
                onClick={() => setPanelOpen(true)}
                className="inline-flex h-10 items-center rounded-md bg-[#1F4B4A] px-4 text-sm font-medium text-white hover:bg-[#193F3E]"
              >
                + New comparison
              </button>
            </div>
          </section>
          <ExperimentCatalog
            data={data}
            onCompare={openComparison}
            onNewComparison={() => setPanelOpen(true)}
          />
        </>
      ) : (
        <>
          <section className="flex flex-col gap-4 border-b border-gray-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-2">
              <GitCompareArrows className="h-4 w-4 text-[#1F4B4A]" />
              <p className="text-[13px] font-medium text-gray-900">Comparison runs</p>
            </div>
            {data.runs.length > 0 ? (
              <label className="flex items-center gap-3 text-[13px] text-gray-600">
                Run
                <select
                  value={selectedRun?.id ?? ""}
                  onChange={(event) => setSelectedRunId(event.target.value)}
                  className="h-10 min-w-72 rounded-md border border-gray-200 bg-white px-3 text-[13px] text-gray-900 outline-none focus:border-[#1F4B4A]"
                >
                  {data.runs.map((run) => (
                    <option key={run.id} value={run.id}>
                      {data.experiments.find((experiment) => experiment.id === run.experimentId)
                        ?.name ?? run.experimentId}{" "}
                      · {formatExperimentDate(run.completedAt ?? run.createdAt)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </section>
          {selectedRun ? (
            <ComparisonWorkspace
              key={selectedRun.id}
              run={selectedRun}
              experimentName={selectedExperiment?.name ?? selectedRun.experimentId}
              repositoryName={projectName}
            />
          ) : (
            <div className="px-5 py-16 text-center">
              <GitCommitHorizontal className="mx-auto h-7 w-7 text-gray-400" />
              <p className="mt-3 font-medium text-gray-900">No comparison runs yet</p>
              <p className="mt-1 text-[13px] text-gray-500">
                Completed and running experiment comparisons will appear here.
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("experiments");
                  setPanelOpen(true);
                }}
                className="mt-6 inline-flex h-10 items-center rounded-md bg-[#1F4B4A] px-4 text-sm font-medium text-white hover:bg-[#193F3E]"
              >
                + New comparison
              </button>
            </div>
          )}
        </>
      )}

      <NewComparisonPanel
        open={panelOpen}
        onClose={() => setPanelOpen(false)}
        data={data}
        projectId={projectId}
        submitting={submitting}
        onSubmit={handleStartComparison}
      />
    </div>
  );
}
