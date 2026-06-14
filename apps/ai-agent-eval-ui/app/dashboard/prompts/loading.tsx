import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function PromptsLoading() {
  return (
    <RouteLoadingProgress
      title="Loading prompts"
      label="Prompts"
      variant="list"
    />
  );
}
