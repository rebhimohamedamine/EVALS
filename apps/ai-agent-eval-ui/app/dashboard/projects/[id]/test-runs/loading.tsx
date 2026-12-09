import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function TestRunsLoading() {
  return (
    <RouteLoadingProgress
      title="Loading test runs"
      label="Test runs"
      variant="table"
    />
  );
}
