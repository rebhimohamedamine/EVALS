import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function PromptsLoading() {
  return (
    <RouteLoadingProgress
      title="Loading prompts"
      label="Prompt Studio"
      variant="list"
    />
  );
}
