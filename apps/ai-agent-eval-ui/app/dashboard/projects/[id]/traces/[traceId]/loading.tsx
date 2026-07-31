import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function TraceLoading() {
  return (
    <RouteLoadingProgress title="Loading trace" label="Trace" variant="table" />
  );
}
