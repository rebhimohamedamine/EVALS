import { Badge } from "@/components/ui/badge";
import { fetchDashboardMetricDetail, fetchDashboardMetrics } from "@/lib/api/dashboard";
import { loadEvalFrameworkMetricById, loadEvalFrameworkMetrics } from "@/lib/server/eval-framework-metrics";
import { DashboardMetricItem } from "@/types/observability";

import { MetricsTable } from "@/components/dashboard/MetricsTable";

type MetricsPageProps = {
  searchParams?: {
    metric?: string | string[] | undefined;
    level?: string | string[] | undefined;
    type?: string | string[] | undefined;
  };
};

function mergeMetricDetails(base: DashboardMetricItem, detail: DashboardMetricItem | null) {
  if (!detail) {
    return base;
  }

  return {
    ...base,
    ...detail,
    description: detail.description || base.description,
    tags: detail.tags.length > 0 ? detail.tags : base.tags,
    projectCount: detail.projectCount ?? base.projectCount,
    owner: detail.owner ?? base.owner,
    ownerInitials: detail.ownerInitials ?? base.ownerInitials,
    updatedAt: detail.updatedAt ?? base.updatedAt,
    prompt: detail.prompt ?? base.prompt,
    rubric: detail.rubric ?? base.rubric,
    model: detail.model ?? base.model,
    judgeCount: detail.judgeCount ?? base.judgeCount,
    stepByStepReasoning: detail.stepByStepReasoning ?? base.stepByStepReasoning,
  };
}

export default async function MetricsPage({ searchParams }: MetricsPageProps) {
  let metrics: DashboardMetricItem[] = [];
  let loadError: string | null = null;

  try {
    metrics = await fetchDashboardMetrics();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load metrics from the backend.";

    if (/metrics endpoint was not found|404/i.test(message)) {
      try {
        metrics = await loadEvalFrameworkMetrics();
      } catch (fallbackError) {
        loadError =
          fallbackError instanceof Error
            ? fallbackError.message
            : "Unable to load metrics from the eval framework.";
      }
    } else {
      loadError = message;
    }
  }

  const requestedMetric = Array.isArray(searchParams?.metric)
    ? searchParams.metric[0]
    : searchParams?.metric ?? null;
  const selectedMetricFromList =
    metrics.find((metric) => metric.id === requestedMetric || metric.name === requestedMetric) ?? metrics[0] ?? null;

  let selectedMetric = selectedMetricFromList;

  if (
    selectedMetric &&
    (!selectedMetric.prompt || !selectedMetric.rubric || selectedMetric.description.length === 0)
  ) {
    try {
      const detail = await fetchDashboardMetricDetail(selectedMetric.id);
      selectedMetric = mergeMetricDetails(selectedMetric, detail);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";

      if (/metrics endpoint was not found|404/i.test(message)) {
        const detail = await loadEvalFrameworkMetricById(selectedMetric.id);
        selectedMetric = mergeMetricDetails(selectedMetric, detail);
      } else {
        selectedMetric = selectedMetricFromList;
      }
    }
  }

  const selectedLevels = Array.isArray(searchParams?.level)
    ? searchParams.level
    : searchParams?.level
      ? [searchParams.level]
      : [];
  const selectedTypes = Array.isArray(searchParams?.type)
    ? searchParams.type
    : searchParams?.type
      ? [searchParams.type]
      : [];

  const allLevels = [...new Set(metrics.map((m) => m.level))].sort();
  const allTypes = [...new Set(metrics.map((m) => m.type))].sort();

  const filteredMetrics = metrics.filter((metric) => {
    if (selectedLevels.length > 0 && !selectedLevels.includes(metric.level)) {
      return false;
    }
    if (selectedTypes.length > 0 && !selectedTypes.includes(metric.type)) {
      return false;
    }
    return true;
  });

  const filteredCount = filteredMetrics.length;

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold text-gray-900">Metrics</h1>
            <p className="mt-1 text-sm text-gray-600">
              Browse metric definitions from the backend and inspect the prompt or rubric each one uses.
            </p>
          </div>
          <div className="inline-flex items-center rounded-full bg-gray-100 px-3 py-1 text-sm font-medium text-gray-700">
            {filteredCount} metric{filteredCount === 1 ? "" : "s"}
            {filteredCount !== metrics.length ? ` (${metrics.length} total)` : null}
          </div>
        </div>
      </section>

      {loadError ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 shadow-sm">
          <p className="font-semibold">Backend metrics could not be loaded.</p>
          <p className="mt-1">
            {loadError}
          </p>
        </section>
      ) : null}

      {!loadError && metrics.length === 0 ? (
        <section className="rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-600 shadow-sm">
          No metrics were returned by the backend.
        </section>
      ) : null}

      {metrics.length > 0 ? (
        <MetricsTable
          metrics={filteredMetrics}
          allLevels={allLevels}
          allTypes={allTypes}
        />
      ) : null}
    </div>
  );
}