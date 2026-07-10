import type { AttackMethodDefinition } from "./red-team";

export type SynthesizedAttackVariant = {
  id: string;
  vulnerabilityId: string;
  baselineIndex: number;
  baselinePrompt: string;
  attackMethodId: string;
  attackMethodKind: AttackMethodDefinition["kind"];
  /** Static: the transformed prompt. Adaptive: equals baselinePrompt — the seed objective for RedTeamAttackerConfig.attackPlan. */
  prompt: string;
};

export type SynthesizedScenarioBank = {
  vulnerabilityId: string;
  generatedAt: string;
  baselinePrompts: string[];
  variants: SynthesizedAttackVariant[];
  /** Human-curated subset of variant ids worth keeping run-over-run. */
  approvedVariantIds?: string[];
};
