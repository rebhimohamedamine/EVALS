import { PromptStudioWorkspace } from "@/components/prompt-optimizations/PromptStudioWorkspace";
import { fetchPromptOptimizationsWorkspace } from "@/lib/api/prompt-optimizations";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";

type PromptsPageProps = {
  params: {
    id: string;
  };
};

export default async function ProjectPromptsPage({ params }: PromptsPageProps) {
  const data = await fetchPromptOptimizationsWorkspace(params.id, forwardedCookieHeader());

  return <PromptStudioWorkspace data={data} projectId={params.id} />;
}
