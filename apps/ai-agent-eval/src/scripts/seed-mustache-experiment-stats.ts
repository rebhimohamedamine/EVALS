/**
 * Materialize a completed mustache-token-template experiment run that goes
 * through compareExperimentResults (bootstrap CI + quality stats) so the
 * repository experiment page can render the new significance cards.
 *
 * Usage:
 *   cd apps/ai-agent-eval
 *   EVAL_FORCE_JSON_STORE=1 bun src/scripts/seed-mustache-experiment-stats.ts
 */
import { v4 as uuidv4 } from "uuid";
import type {
  RepositoryExperimentDefinition,
  RepositoryExperimentResult,
  RepositoryExperimentRun,
} from "../domain/repository-experiments";
import { compareExperimentResults } from "../application/use-cases/execute-repository-experiment-run.use-case";
import { saveRepositoryExperimentRun } from "../infrastructure/persistence/repository-experiment-run.store";

function buildCases(params: {
  totalTokens: number;
  score: number;
}): RepositoryExperimentResult {
  const cases = Array.from({ length: 20 }, (_, index) => ({
    id: `chart-case-${index + 1}`,
    input: `Create a chart for case ${index + 1}`,
    expected: "No unresolved mustache tokens",
    output:
      params.score >= 1
        ? `Chart ready for case ${index + 1}`
        : `Partial chart for case ${index + 1}`,
    score: params.score,
    passed: params.score >= 0.8,
    latencyMs: 1200 + index * 10,
    tokens: {
      prompt: Math.round(params.totalTokens * 0.8),
      completion: Math.round(params.totalTokens * 0.2),
      total: params.totalTokens,
      source: "provider" as const,
    },
    costUsd: 0,
    metadata: {
      caseType: "chart",
      difficulty: index % 2 === 0 ? "basic" : "medium",
    },
  }));

  return {
    summary: {
      total: cases.length,
      passed: cases.filter((item) => item.passed).length,
      failed: cases.filter((item) => !item.passed).length,
      successRate:
        cases.filter((item) => item.passed).length / Math.max(cases.length, 1),
      avgScore:
        cases.reduce((sum, item) => sum + item.score, 0) / Math.max(cases.length, 1),
      latencyMsAvg:
        cases.reduce((sum, item) => sum + item.latencyMs, 0) /
        Math.max(cases.length, 1),
      promptTokens: cases.reduce(
        (sum, item) => sum + (item.tokens.prompt ?? 0),
        0,
      ),
      completionTokens: cases.reduce(
        (sum, item) => sum + (item.tokens.completion ?? 0),
        0,
      ),
      totalTokens: cases.reduce(
        (sum, item) => sum + (item.tokens.total ?? 0),
        0,
      ),
      costUsd: 0,
    },
    cases,
  };
}

const experiment = {
  id: "mustache-token-template",
  name: "Mustache Token Template Token Usage",
  type: "git_compare",
  datasetName: "qwery-core-chart-generation",
  dataset: { name: "qwery-core-chart-generation", snapshot: true },
  baselineVariantId: "baseline",
  variants: [
    {
      id: "baseline",
      label: "Before Mustache templates",
      ref: "f74492602844f91b733521935046a93bc0b683dc",
    },
    {
      id: "candidate",
      label: "After Mustache templates",
      ref: "3008db62947cb30962fba54c7313d865505ac037",
    },
  ],
  primaryMetric: {
    name: "total_tokens",
    direction: "lower_is_better",
  },
  metrics: [
    "total_tokens",
    "avg_score",
    "success_rate",
    "latency_ms",
  ],
  guardrails: [
    {
      metric: "avg_score",
      direction: "higher_is_better",
      maxRegression: 0.01,
    },
    {
      metric: "success_rate",
      direction: "higher_is_better",
      maxRegression: 0.02,
    },
  ],
  metricConfig: {
    primary: "total_tokens",
    optimize: "lower",
    secondary: ["avg_score", "success_rate"],
  },
  execution: {
    repetitions: 1,
    caseConcurrency: 1,
  },
  slices: ["caseType", "difficulty"],
} as RepositoryExperimentDefinition;

const baseline = buildCases({ totalTokens: 220, score: 1 });
const candidate = buildCases({ totalTokens: 110, score: 1 });
const compared = compareExperimentResults({
  experiment,
  baseline,
  candidate,
});

const now = new Date().toISOString();
const runId = uuidv4();
const run: RepositoryExperimentRun = {
  id: runId,
  repositoryId: "qwery-core",
  experimentId: "mustache-token-template",
  datasetId: "qwery-core-chart-generation",
  datasetName: "qwery-core-chart-generation",
  dataset: experiment.dataset,
  status: "completed",
  primaryMetric: experiment.primaryMetric,
  metrics: experiment.metrics,
  guardrails: experiment.guardrails,
  variants: [
    {
      variantId: "baseline",
      label: "Before Mustache templates",
      gitRef: experiment.variants[0]!.ref,
      gitSha: "f74492602844f91b733521935046a93bc0b683dc",
      agentVersion: "mustache-token-template:baseline:f7449260",
      worktreePath: null,
      evalRunId: null,
      serverUrl: null,
      command: null,
      exitCode: 0,
      resultPath: null,
      result: baseline,
      startedAt: now,
      completedAt: now,
      status: "completed",
      errorMessage: null,
      logs: [],
    },
    {
      variantId: "candidate",
      label: "After Mustache templates",
      gitRef: experiment.variants[1]!.ref,
      gitSha: "3008db62947cb30962fba54c7313d865505ac037",
      agentVersion: "mustache-token-template:candidate:3008db62",
      worktreePath: null,
      evalRunId: null,
      serverUrl: null,
      command: null,
      exitCode: 0,
      resultPath: null,
      result: candidate,
      startedAt: now,
      completedAt: now,
      status: "completed",
      errorMessage: null,
      logs: [],
    },
  ],
  model: "ollama-cloud/minimax-m2.5",
  keepWorktrees: false,
  comparison: compared.comparison,
  caseComparisons: compared.caseComparisons,
  guardrailResults: compared.guardrails,
  execution: experiment.execution,
  createdAt: now,
  startedAt: now,
  completedAt: now,
  errorMessage: null,
};

await saveRepositoryExperimentRun(run);

console.log(
  JSON.stringify(
    {
      runId: run.id,
      experimentId: run.experimentId,
      status: run.status,
      winner: run.comparison?.winner,
      conclusion: run.comparison?.conclusion,
      stats: run.comparison?.stats,
    },
    null,
    2,
  ),
);
