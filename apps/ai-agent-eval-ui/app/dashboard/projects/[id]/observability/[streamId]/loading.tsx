import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function ObservabilityLoading() {
  return (
    <RouteLoadingProgress
      title="Loading observability"
      label="Observability"
      variant="table"
    />
  );
}
