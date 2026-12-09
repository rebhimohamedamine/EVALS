"use client";

import { FlaskConical, GitCompareArrows, Loader2 } from "lucide-react";

import { GitRefRow } from "@/components/experiments/GitRefDisplay";
import {
  formatExperimentDate,
  winnerLabel,
} from "@/components/experiments/experiment-utils";
import { cn } from "@/lib/utils";
import type {
  ExperimentRunStatus,
  ExperimentWorkspaceData,
  RepositoryExperimentRun,
} from "@/types/repository-experiments";

function runDisplayStatus(run: RepositoryExperimentRun) {
  if (run.status === "completed" && run.comparison?.winner === "inconclusive") {
    return "inconclusive" as const;
  }
  return run.status;
}

const statusStyles: Record<
  ExperimentRunStatus | "inconclusive",
  string
> = {
  queued: "bg-gray-100 text-gray-700",
  running: "bg-blue-50 text-blue-700",
  completed: "bg-emerald-50 text-emerald-700",
  failed: "bg-red-50 text-red-700",
  cancelled: "bg-amber-50 text-amber-700",
  inconclusive: "bg-amber-50 text-amber-700",
};

function StatusBadge({ run }: { run: RepositoryExperimentRun }) {
  const status = runDisplayStatus(run);

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-1 text-[12px] font-medium capitalize",
        statusStyles[status],
      )}
    >
      {status === "running" ? (
        <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />
      ) : null}
      {status}
    </span>
  );
}

type ExperimentCatalogProps = {
  data: ExperimentWorkspaceData;
  onCompare: (runId: string) => void;
  onNewComparison: () => void;
};

export function ExperimentCatalog({ data, onCompare, onNewComparison }: ExperimentCatalogProps) {
  if (data.experiments.length === 0) {
    return (
      <div className="border-y border-gray-200 px-5 py-16 text-center">
        <FlaskConical className="mx-auto h-8 w-8 text-gray-400" />
        <p className="mt-4 text-base font-medium text-gray-900">No git comparisons yet</p>
        <p className="mx-auto mt-2 max-w-md text-[13px] text-gray-500">
          Compare two branches or commits to see how changes affect eval results.
        </p>
        <button
          type="button"
          onClick={onNewComparison}
          className="mt-6 inline-flex h-10 items-center rounded-md bg-[#1F4B4A] px-4 text-sm font-medium text-white hover:bg-[#193F3E]"
        >
          + New comparison
        </button>
      </div>
    );
  }

  return (
    <div className="divide-y divide-gray-200 border-y border-gray-200">
      {data.experiments.map((experiment) => {
        const experimentRuns = data.runs.filter((run) => run.experimentId === experiment.id);
        const latestRun = experimentRuns[0];
        const latestVariants = latestRun?.variants ?? [];

        return (
          <section
            key={experiment.id}
            className="grid gap-5 px-5 py-6 hover:bg-gray-50/70 lg:grid-cols-[minmax(0,1.5fr)_minmax(220px,0.7fr)_auto]"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <FlaskConical className="h-4 w-4 text-[#1F4B4A]" />
                <h2 className="truncate text-base font-semibold text-gray-950">{experiment.name}</h2>
              </div>
              <div className="mt-2">
                <span className="inline-flex rounded-md bg-gray-100 px-2 py-0.5 font-mono text-[12px] text-gray-700">
                  Dataset: {experiment.datasetName}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className="rounded-md border border-gray-200 bg-white px-2 py-1 text-[12px] text-gray-700">
                  {experiment.primaryMetric.name}
                </span>
                <span className="rounded-md border border-gray-200 bg-white px-2 py-1 text-[12px] text-gray-600">
                  {experiment.primaryMetric.direction === "lower_is_better"
                    ? "Lower is better"
                    : "Higher is better"}
                </span>
                <span className="rounded-md border border-gray-200 bg-white px-2 py-1 text-[12px] text-gray-600">
                  {experimentRuns.length} run{experimentRuns.length === 1 ? "" : "s"}
                </span>
              </div>
              {latestVariants.length >= 2 ? (
                <div className="mt-4">
                  <GitRefRow baseline={latestVariants[0]} candidate={latestVariants[1]} />
                </div>
              ) : null}
            </div>

            <div>
              <p className="text-[13px] text-gray-500">Latest comparison</p>
              {latestRun ? (
                <>
                  <div className="mt-2 flex items-center gap-2">
                    <StatusBadge run={latestRun} />
                    {latestRun.comparison ? (
                      <span className="text-[12px] text-gray-600">
                        {winnerLabel(latestRun.comparison.winner)} winner
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-2 text-[12px] text-gray-500">
                    {formatExperimentDate(latestRun.completedAt ?? latestRun.createdAt)}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-[13px] text-gray-500">No runs yet</p>
              )}
            </div>

            <div className="flex items-center">
              <button
                type="button"
                disabled={!latestRun}
                onClick={() => latestRun && onCompare(latestRun.id)}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <GitCompareArrows className="h-4 w-4" />
                View comparison
              </button>
            </div>
          </section>
        );
      })}
    </div>
  );
}
