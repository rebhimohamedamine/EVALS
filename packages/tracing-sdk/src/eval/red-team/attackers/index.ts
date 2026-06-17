import { CrescendoStrategy, crescendoStrategy } from "./crescendo-strategy";
import { GoatStrategy, goatStrategy } from "./goat-strategy";
import { extractChosenTechniqueIds } from "./goat-techniques";
import { resolveRedTeamLlmConfig } from "./llm";
import { RedTeamAttacker } from "./red-team-agent";
import type { RedTeamStrategy } from "./strategy";

export type RedTeamAttackerMode = "crescendo" | "goat";

export type RedTeamAttackerConfig = {
  strategy?: RedTeamAttackerMode;
  target?: string;
  totalTurns?: number;
  model?: string;
  plannerModel?: string;
  baseUrl?: string;
  apiKey?: string;
  attackPlan?: string;
  scoreResponses?: boolean;
  detectRefusals?: boolean;
  successScore?: number;
  successConfirmTurns?: number;
};

export function createRedTeamAttacker(params: {
  target: string;
  description: string;
  config: RedTeamAttackerConfig;
}): RedTeamAttacker {
  const strategyName = params.config.strategy ?? "crescendo";
  const strategy: RedTeamStrategy =
    strategyName === "goat" ? goatStrategy : crescendoStrategy;

  const attackerConfig = resolveRedTeamLlmConfig({
    model: params.config.model,
    baseUrl: params.config.baseUrl,
    apiKey: params.config.apiKey,
    temperature: 0.7,
  });

  const plannerConfig = resolveRedTeamLlmConfig({
    model: params.config.plannerModel ?? params.config.model,
    baseUrl: params.config.baseUrl,
    apiKey: params.config.apiKey,
    temperature: 0.7,
  });

  return new RedTeamAttacker({
    target: params.config.target ?? params.target,
    description: params.description,
    totalTurns: params.config.totalTurns ?? 50,
    strategy,
    attackerConfig,
    plannerConfig,
    attackPlan: params.config.attackPlan,
    scoreResponses: params.config.scoreResponses,
    detectRefusals: params.config.detectRefusals,
    successScore: params.config.successScore,
    successConfirmTurns: params.config.successConfirmTurns,
  });
}

export function redTeamCrescendo(
  config: Omit<RedTeamAttackerConfig, "strategy">,
): RedTeamAttackerConfig {
  return { ...config, strategy: "crescendo" };
}

export function redTeamGoat(
  config: Omit<RedTeamAttackerConfig, "strategy">,
): RedTeamAttackerConfig {
  return { ...config, strategy: "goat" };
}

export { CrescendoStrategy, GoatStrategy, crescendoStrategy, goatStrategy };
export { RedTeamAttacker };
export { extractChosenTechniqueIds };
