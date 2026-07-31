import { PromptStudioWorkspace } from "@/components/prompt-optimizations/PromptStudioWorkspace";
import { fetchPromptOptimizationsWorkspace } from "@/lib/api/prompt-optimizations";

export default async function PromptsPage() {
  const data = await fetchPromptOptimizationsWorkspace();

  return <PromptStudioWorkspace data={data} />;
}
