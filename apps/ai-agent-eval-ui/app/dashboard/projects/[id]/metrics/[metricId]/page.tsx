import { notFound } from "next/navigation";

import { MetricDetailView } from "@/components/metrics/MetricDetailView";
import { loadMetricDetail } from "@/lib/server/metric-detail";

type MetricDetailPageProps = {
  params: {
    id: string;
    metricId: string;
  };
};

export default async function ProjectMetricDetailPage({ params }: MetricDetailPageProps) {
  const selectedMetric = await loadMetricDetail(params.metricId);

  if (!selectedMetric) {
    notFound();
  }

  return (
    <MetricDetailView
      metric={selectedMetric}
      listBasePath={`/dashboard/projects/${params.id}/metrics`}
    />
  );
}
