import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function ConnectorsLoading() {
  return (
    <RouteLoadingProgress
      title="Loading connectors"
      label="Connectors"
      variant="list"
    />
  );
}
