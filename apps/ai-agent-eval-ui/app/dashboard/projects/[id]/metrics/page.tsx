import { Suspense } from "react";

import { MetricsWorkspace } from "@/components/metrics/MetricsWorkspace";
import { fetchDashboardMetrics } from "@/lib/api/dashboard";
import { loadEvalFrameworkMetrics } from "@/lib/server/eval-framework-metrics";
import { DashboardMetricItem } from "@/types/observability";

type MetricsPageProps = {
  params: {
    id: string;
  };
};

export default async function ProjectMetricsPage({ params }: MetricsPageProps) {
  let metrics: DashboardMetricItem[] = [];
  let loadError: string | null = null;

  try {
    metrics = await loadEvalFrameworkMetrics();
  } catch (error) {
    try {
      metrics = await fetchDashboardMetrics();
    } catch (fallbackError) {
      loadError =
        fallbackError instanceof Error
          ? fallbackError.message
          : error instanceof Error
            ? error.message
            : "Unable to load metrics.";
    }
  }

  return (
    <Suspense fallback={null}>
      <MetricsWorkspace
        metrics={metrics}
        loadError={loadError}
        basePath={`/dashboard/projects/${params.id}/metrics`}
      />
    </Suspense>
  );
}
