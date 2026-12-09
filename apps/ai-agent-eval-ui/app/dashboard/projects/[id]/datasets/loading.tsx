import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function DatasetsLoading() {
  return (
    <RouteLoadingProgress
      title="Loading datasets"
      label="Datasets"
      variant="table"
    />
  );
}
