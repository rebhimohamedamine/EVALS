import { LLMJudgeIntegrations } from "@/components/integrations/LLMJudgeIntegrations";
import { fetchLLMJudgeIntegrations } from "@/lib/api/evaluation";
import type { LLMJudgeIntegration } from "@/lib/api/evaluation";

export default async function ProjectIntegrationsPage({
  params,
}: {
  params: { id: string };
}) {
  let integrations: LLMJudgeIntegration[] = [];
  try {
    integrations = await fetchLLMJudgeIntegrations(params.id);
  } catch {
    integrations = [];
  }
  return <LLMJudgeIntegrations projectId={params.id} initialIntegrations={integrations} />;
}
