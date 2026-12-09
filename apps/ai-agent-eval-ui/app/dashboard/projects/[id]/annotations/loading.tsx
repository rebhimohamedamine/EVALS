import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function AnnotationsLoading() {
  return (
    <RouteLoadingProgress
      title="Loading annotations"
      label="Annotations"
      variant="list"
    />
  );
}
