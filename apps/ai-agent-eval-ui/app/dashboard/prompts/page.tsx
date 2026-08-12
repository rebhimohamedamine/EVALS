import { PromptStudioWorkspace } from "@/components/prompt-optimizations/PromptStudioWorkspace";
import { fetchPromptOptimizationsWorkspace } from "@/lib/api/prompt-optimizations";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";

export default async function PromptsPage() {
  const data = await fetchPromptOptimizationsWorkspace(undefined, forwardedCookieHeader());

  return <PromptStudioWorkspace data={data} />;
}
