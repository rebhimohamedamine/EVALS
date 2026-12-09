import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function PromptsLoading() {
  return (
    <RouteLoadingProgress
      title="Loading prompt studio"
      label="Prompts"
      variant="list"
    />
  );
}
