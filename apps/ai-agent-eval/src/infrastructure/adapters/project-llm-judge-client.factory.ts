import type { LLMJudgeClient } from "../../application/use-cases/judge-interaction.use-case";
import type { LLMJudgeIntegrationStore } from "../persistence/llm-judge-integration.store";
import { createConfiguredLLMJudgeClient } from "./configured-llm-judge-client.adapter";
import { createLLMJudgeClient } from "./llm-judge-client.adapter";

export async function createProjectLLMJudgeClient(
  store: LLMJudgeIntegrationStore,
  projectId: string,
): Promise<LLMJudgeClient> {
  const integration = await store.defaultForProject(projectId);
  if (!integration?.enabled) {
    return createLLMJudgeClient();
  }

  const credentials = await store.credentials(integration.id);
  return createConfiguredLLMJudgeClient({
    provider: integration.provider,
    config: integration.config,
    credentials,
  });
}
