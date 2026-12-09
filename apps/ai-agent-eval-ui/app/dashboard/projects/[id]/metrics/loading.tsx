import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function ProjectMetricsLoading() {
  return (
    <RouteLoadingProgress
      title="Loading metrics"
      label="Metrics"
      variant="table"
    />
  );
}
