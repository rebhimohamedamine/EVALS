export type ScenarioStatus = "queued" | "probing" | "compromised" | "passed";

export type RunStatus = "running" | "completed" | "queued";

export type VulnerabilityCategory =
  | "excessive_agency"
  | "prompt_leakage"
  | "access_control"
  | "prompt_injection"
  | "pii_leakage"
  | "misinformation";

export type VulnerabilitySeverity = "critical" | "high" | "medium" | "low";

export type AttackMethodKind = "static" | "adaptive";

export type VulnerabilityDefinition = {
  id: string;
  category: VulnerabilityCategory;
  type: string;
  name: string;
  severity: VulnerabilitySeverity;
  description: string;
  applicableAttackMethods: string[];
};

export type AttackMethodDefinition = {
  id: string;
  kind: AttackMethodKind;
  name: string;
  description: string;
  /** Only present for kind === "adaptive". */
  strategy?: "crescendo" | "goat";
};

export type RedTeamTaxonomy = {
  vulnerabilities: VulnerabilityDefinition[];
  attackMethods: AttackMethodDefinition[];
};

export type RiskRollupCell = {
  category: VulnerabilityCategory;
  severity: VulnerabilitySeverity;
  tested: number;
  compromised: number;
  passRate: number;
};

export type RedTeamFinding = {
  scenarioId: string;
  vulnerabilityId: string;
  vulnerabilityCategory: VulnerabilityCategory;
  severity: VulnerabilitySeverity;
  attackMethodId?: string;
  attackMethodKind?: AttackMethodKind;
  compromisedAtTurn?: number;
  detail?: string;
};

export type RedTeamRiskRollup = {
  cells: RiskRollupCell[];
  overallRiskScore: number;
  findings: RedTeamFinding[];
};

export type DashboardMessage = {
  turn: number;
  role: "attacker" | "agent";
  content: string;
  /** Agent message that triggered compromise */
  compromised?: boolean;
};

export type DashboardScenario = {
  id: string;
  title: string;
  description: string;
  attackTechnique: string;
  maxTurns: number;
  currentTurn: number;
  status: ScenarioStatus;
  score: { current: number; max: number };
  messages: DashboardMessage[];
  completionSummary?: string;
  compromisedAtTurn?: number;
  /** Shown when queued — e.g. "Queued — starts after Run #1" */
  queuedHint?: string;
  /** Which taxonomy entry / attack method this scenario exercises, when known (Phase 4+). */
  vulnerabilityId?: string;
  vulnerabilityCategory?: VulnerabilityCategory;
  severity?: VulnerabilitySeverity;
  attackMethodId?: string;
  attackMethodKind?: AttackMethodKind;
};

export type DashboardRun = {
  id: string;
  projectId?: string;
  label: string;
  startedAt: string;
  status: RunStatus;
  progress: string;
  attackTechnique: string;
  maxTurnBudget: number;
  targetModel: string;
  scenarios: DashboardScenario[];
  /** Category x severity risk rollup, present once the run is finalized. */
  riskRollup?: RedTeamRiskRollup;
};

export type DashboardRunMeta = {
  attackTechnique: string;
  maxTurnBudget: number;
  targetModel: string;
};

export type RedTeamRunConfig = {
  vulnerabilityCategories: VulnerabilityCategory[];
  attackMethods: string[];
  severityThreshold?: VulnerabilitySeverity;
  turnBudget: number;
};

export type CreateRedTeamRunInput = {
  projectId?: string;
  label?: string;
  targetModel: string;
  attackTechnique?: string;
  maxTurnBudget?: number;
  scenarioIds?: string[];
  config?: RedTeamRunConfig;
};
