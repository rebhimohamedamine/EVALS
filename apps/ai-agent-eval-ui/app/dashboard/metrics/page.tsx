import { loadEvalFrameworkMetrics } from "@/lib/server/eval-framework-metrics";
import { fetchDashboardMetrics } from "@/lib/api/dashboard";
import { DashboardMetricItem } from "@/types/observability";

import { Suspense } from "react";

import { MetricsWorkspace } from "@/components/metrics/MetricsWorkspace";

export default async function MetricsPage() {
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
      <MetricsWorkspace metrics={metrics} loadError={loadError} />
    </Suspense>
  );
}
