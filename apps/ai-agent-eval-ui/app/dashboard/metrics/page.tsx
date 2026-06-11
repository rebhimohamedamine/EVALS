import { fetchDashboardMetrics } from "@/lib/api/dashboard";
import { loadEvalFrameworkMetrics } from "@/lib/server/eval-framework-metrics";
import { DashboardMetricItem } from "@/types/observability";

import { MetricsTable } from "@/components/dashboard/MetricsTable";

type MetricsPageProps = {
  searchParams?: {
    metric?: string | string[] | undefined;
    level?: string | string[] | undefined;
    type?: string | string[] | undefined;
  };
};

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
    <div className="space-y-6">
      <header className="border-b border-gray-200 pb-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold text-gray-900">Metrics</h1>
            <p className="mt-1 text-sm text-gray-600">
              Browse the metrics available in Qwery Eval and inspect their read-only definitions.
            </p>
          </div>
          <p className="text-sm font-medium text-gray-500">
            {filteredCount} metric{filteredCount === 1 ? "" : "s"}
            {filteredCount !== metrics.length ? ` (${metrics.length} total)` : null}
          </p>
        </div>
      </header>

      {loadError ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 shadow-sm">
          <p className="font-semibold">Backend metrics could not be loaded.</p>
          <p className="mt-1">
            {loadError}
          </p>
        </section>
      ) : null}

      {!loadError && metrics.length === 0 ? (
        <section className="border-y border-gray-200 py-8 text-sm text-gray-600">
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
