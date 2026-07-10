import { notFound } from "next/navigation";

import { MetricDetailView } from "@/components/metrics/MetricDetailView";
import { fetchDashboardMetricDetail, fetchDashboardMetrics } from "@/lib/api/dashboard";
import { loadEvalFrameworkMetricById, loadEvalFrameworkMetrics } from "@/lib/server/eval-framework-metrics";
import { DashboardMetricItem } from "@/types/observability";

type MetricDetailPageProps = {
  params: Promise<{
    id: string;
  }>;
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
    definitionSource: detail.definitionSource ?? base.definitionSource,
    selectionStorage: detail.selectionStorage ?? base.selectionStorage,
    requiredInputs: detail.requiredInputs.length > 0 ? detail.requiredInputs : base.requiredInputs,
    scoringMethod: detail.scoringMethod ?? base.scoringMethod,
    passCondition: detail.passCondition ?? base.passCondition,
    rubricId: detail.rubricId ?? base.rubricId,
    rubricVersion: detail.rubricVersion ?? base.rubricVersion,
    runtimeInputs: detail.runtimeInputs.length > 0 ? detail.runtimeInputs : base.runtimeInputs,
  };
}

export default async function MetricDetailPage({ params }: MetricDetailPageProps) {
  const { id } = await params;

  let selectedMetric: DashboardMetricItem | null = null;

  try {
    const allMetrics = await loadEvalFrameworkMetrics();
    selectedMetric = allMetrics.find((metric) => metric.id === id || metric.name === id) ?? null;
  } catch {
    try {
      const allMetrics = await fetchDashboardMetrics();
      selectedMetric = allMetrics.find((metric) => metric.id === id || metric.name === id) ?? null;
    } catch {
      // The not-found state below handles unavailable metric sources.
    }
  }

  if (!selectedMetric) {
    notFound();
  }

  if (!selectedMetric.prompt || !selectedMetric.rubric || selectedMetric.description.length === 0) {
    try {
      const detail = await loadEvalFrameworkMetricById(selectedMetric.id);
      selectedMetric = mergeMetricDetails(selectedMetric, detail);
    } catch {
      try {
        const detail = await fetchDashboardMetricDetail(selectedMetric.id);
        selectedMetric = mergeMetricDetails(selectedMetric, detail);
      } catch {
        // Keep the list response when no richer definition is available.
      }
    }
  }

  return <MetricDetailView metric={selectedMetric} />;
}
