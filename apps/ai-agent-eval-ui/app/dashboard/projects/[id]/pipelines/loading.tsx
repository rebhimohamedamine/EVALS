import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function PipelinesLoading() {
  return (
    <RouteLoadingProgress
      title="Loading pipelines"
      label="Pipelines"
      variant="list"
    />
  );
}
