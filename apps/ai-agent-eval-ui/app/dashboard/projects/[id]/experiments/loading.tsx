import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function ExperimentsLoading() {
  return (
    <RouteLoadingProgress
      title="Loading experiments"
      label="Experiments"
      variant="list"
    />
  );
}
