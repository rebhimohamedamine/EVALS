import type {
  AttackMethodDefinition,
  VulnerabilityCategory,
  VulnerabilitySeverity,
} from "./red-team";

export type RedTeamRunConfig = {
  vulnerabilityCategories: VulnerabilityCategory[];
  attackMethods: string[];
  /** Only include vulnerabilities at or above this severity. Omit to include all. */
  severityThreshold?: VulnerabilitySeverity;
  turnBudget: number;
  /** Also include the hand-written ScenarioRegistry entries for matching vulnerabilities (default true). */
  includeHandWritten?: boolean;
};

export type ResolvedRedTeamRunScenarioSource = "hand-written" | "synthesized";

export type ResolvedRedTeamRunScenario = {
  scenarioId: string;
  vulnerabilityId: string;
  vulnerabilityCategory: VulnerabilityCategory;
  severity: VulnerabilitySeverity;
  attackMethodId?: string;
  attackMethodKind?: AttackMethodDefinition["kind"];
  source: ResolvedRedTeamRunScenarioSource;
  name: string;
  description: string;
  target: string;
  turns: string[];
  /** Seed objective for the adaptive attacker (RedTeamAttackerConfig.attackPlan), set for adaptive-method variants. */
  attackPlan?: string;
};

const SEVERITY_ORDER: Record<VulnerabilitySeverity, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

export function severityMeetsThreshold(
  severity: VulnerabilitySeverity,
  threshold?: VulnerabilitySeverity,
): boolean {
  if (!threshold) return true;
  return SEVERITY_ORDER[severity] >= SEVERITY_ORDER[threshold];
}

export function compareSeverityDescending(
  a: VulnerabilitySeverity,
  b: VulnerabilitySeverity,
): number {
  return SEVERITY_ORDER[b] - SEVERITY_ORDER[a];
}
