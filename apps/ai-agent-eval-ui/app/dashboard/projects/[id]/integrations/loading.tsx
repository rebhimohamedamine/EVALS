import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function IntegrationsLoading() {
  return (
    <RouteLoadingProgress
      title="Loading integrations"
      label="Integrations"
      variant="list"
    />
  );
}
