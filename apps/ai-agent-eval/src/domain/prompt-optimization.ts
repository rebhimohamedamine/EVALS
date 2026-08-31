import { z } from "zod";

export const promptOptimizationAlgorithmSchema = z.enum(["GEPA", "MIPROv2"]);
export type PromptOptimizationAlgorithm = z.infer<
  typeof promptOptimizationAlgorithmSchema
>;

/** Legacy single-metric playground scorers (Phase 0–2). Prefer `metrics` + packs. */
export const promptOptimizationLegacyMetricSchema = z.enum([
  "equals",
  "json_schema",
  "geval",
  "levenshtein",
]);
export type PromptOptimizationLegacyMetric = z.infer<
  typeof promptOptimizationLegacyMetricSchema
>;

/**
 * Where the candidate prompt is executed during optimization.
 * Phase 2+ wires connector/agentUrl to AgentExecutorPort (SDK engine);
 * llm_integration / eval_agent remain generation backends for both engines.
 */
export const promptOptimizationTargetSchema = z
  .object({
    type: z.enum(["connector", "agentUrl", "llm_integration", "eval_agent"]),
    id: z.string().min(1).max(200).optional(),
    url: z.string().url().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type === "connector" && !value.id?.trim()) {
      ctx.addIssue({
        code: "custom",
        message: "target.id is required when type is connector.",
        path: ["id"],
      });
    }
    if (value.type === "agentUrl" && !value.url?.trim()) {
      ctx.addIssue({
        code: "custom",
        message: "target.url is required when type is agentUrl.",
        path: ["url"],
      });
    }
    if (value.type === "llm_integration" && !value.id?.trim()) {
      ctx.addIssue({
        code: "custom",
        message: "target.id is required when type is llm_integration.",
        path: ["id"],
      });
    }
  });
export type PromptOptimizationTarget = z.infer<
  typeof promptOptimizationTargetSchema
>;

/** DeepEval-aligned GEPA knobs (defaults match deepeval.optimizer.algorithms.gepa). */
export const gepaConfigSchema = z.object({
  iterations: z.number().int().min(1).max(50).optional().default(5),
  paretoSize: z.number().int().min(1).max(100).optional().default(3),
  minibatchSize: z.number().int().min(1).max(100).optional().default(8),
  patience: z.number().int().min(1).max(50).optional().default(3),
  seed: z.number().int().optional(),
  tieBreaker: z
    .enum(["prefer_child", "prefer_root", "random"])
    .optional()
    .default("prefer_child"),
});
export type GepaConfig = z.infer<typeof gepaConfigSchema>;

/** DeepEval-aligned MIPROv2 knobs (defaults match deepeval MIPROV2 ctor). */
export const miprov2ConfigSchema = z.object({
  numCandidates: z.number().int().min(1).max(50).optional().default(10),
  numTrials: z.number().int().min(1).max(200).optional().default(30),
  minibatchSize: z.number().int().min(1).max(200).optional().default(25),
  minibatchFullEvalSteps: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(10),
  maxBootstrappedDemos: z.number().int().min(0).max(20).optional().default(4),
  maxLabeledDemos: z.number().int().min(0).max(20).optional().default(4),
  numDemonstrationSets: z.number().int().min(1).max(50).optional().default(5),
  seed: z.number().int().optional(),
  searchStrategy: z.enum(["tpe", "epsilon_greedy"]).optional().default("tpe"),
  epsilon: z.number().min(0).max(1).optional().default(0.2),
});
export type Miprov2Config = z.infer<typeof miprov2ConfigSchema>;

/** Concurrency + soft call budgets for cost control. */
export const promptOptimizationRunConfigSchema = z.object({
  maxConcurrent: z.number().int().min(1).max(32).optional().default(1),
  maxGenerationCalls: z.number().int().min(1).max(100_000).optional(),
  maxRewriteCalls: z.number().int().min(1).max(100_000).optional(),
});
export type PromptOptimizationRunConfig = z.infer<
  typeof promptOptimizationRunConfigSchema
>;

/**
 * Partial EvaluationMetricsConfig — wired to CaseMetricScorer under the SDK engine.
 */
export const promptOptimizationMetricsConfigSchema = z
  .object({
    sql: z.array(z.string().min(1)).optional(),
    chart: z.array(z.string().min(1)).optional(),
    tool: z.array(z.string().min(1)).optional(),
    overall: z.array(z.string().min(1)).optional(),
    span: z.array(z.string().min(1)).optional(),
    trace: z.array(z.string().min(1)).optional(),
    session: z.array(z.string().min(1)).optional(),
  })
  .passthrough();
export type PromptOptimizationMetricsConfig = z.infer<
  typeof promptOptimizationMetricsConfigSchema
>;

export const promptOptimizationMetricParamsSchema = z
  .object({
    caseSensitive: z.boolean().optional(),
    jsonSchema: z.string().max(20_000).optional(),
    taskIntroduction: z.string().max(10_000).optional(),
    evaluationCriteria: z.string().max(10_000).optional(),
    referenceKey: z.string().max(120).optional(),
  })
  .optional();

export const promptOptimizationCandidateScoreSchema = z
  .object({
    goldenId: z.string(),
    goldenIndex: z.number(),
    input: z.string(),
    expectedOutput: z.string().optional(),
    actualOutput: z.string(),
    scoresByMetric: z.record(z.string(), z.number()),
    aggregate: z.number(),
    metrics: z.array(
      z
        .object({
          name: z.string(),
          category: z.string().optional(),
          score: z.number(),
          passed: z.boolean().optional(),
          detail: z.string().optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

export const promptOptimizationAcceptedIterationSchema = z.object({
  iteration: z.number(),
  beforeId: z.string(),
  afterId: z.string(),
  beforeScore: z.number(),
  afterScore: z.number(),
  delta: z.number(),
});

export const createPromptOptimizationReportSchema = z.object({
  projectId: z.string().optional(),
  label: z.string().optional(),
  optimizationId: z.string().min(1),
  algorithm: z.string().min(1),
  bestId: z.string().min(1),
  acceptedIterations: z.array(promptOptimizationAcceptedIterationSchema),
  parents: z.record(z.string(), z.string().nullable()),
  scores: z.record(z.string(), z.array(promptOptimizationCandidateScoreSchema)),
  /**
   * DeepEval-shaped Pareto / full-eval archive: candidateId → per-golden
   * aggregate vector. Rich UI detail stays in `scores`; algorithms use this.
   */
  paretoScores: z.record(z.string(), z.array(z.number())).optional(),
  // A `Prompt.toJSON()` value: `{textTemplate}` or `{messagesTemplate}` — kept
  // loose since the SDK owns that shape and this is a display-only mirror.
  prompts: z.record(z.string(), z.record(z.string(), z.unknown())),
  /** Echo of run target / knobs for history UIs (optional on older reports). */
  target: promptOptimizationTargetSchema.optional(),
  gepa: gepaConfigSchema.partial().optional(),
  miprov2: miprov2ConfigSchema.partial().optional(),
  metricPacks: z.array(z.string().min(1)).optional(),
  metricsConfig: promptOptimizationMetricsConfigSchema.optional(),
  engine: z.enum(["legacy", "sdk"]).optional(),
  runConfig: promptOptimizationRunConfigSchema.partial().optional(),
  usage: z
    .object({
      generationCalls: z.number().int().nonnegative(),
      rewriteCalls: z.number().int().nonnegative(),
      charsIn: z.number().int().nonnegative(),
      charsOut: z.number().int().nonnegative(),
    })
    .optional(),
});

export type CreatePromptOptimizationReportInput = z.infer<
  typeof createPromptOptimizationReportSchema
>;

export type StoredPromptOptimizationReport =
  CreatePromptOptimizationReportInput & {
    id: string;
    projectId: string;
    label: string;
    goldenCount: number;
    baselineScore: number | null;
    bestScore: number | null;
    createdAt: string;
  };

export type PromptOptimizationReportSummary = {
  id: string;
  projectId: string;
  label: string;
  algorithm: string;
  bestId: string;
  goldenCount: number;
  baselineScore: number | null;
  bestScore: number | null;
  createdAt: string;
};

export const DEFAULT_GEPA_CONFIG: GepaConfig = gepaConfigSchema.parse({});
export const DEFAULT_MIPROV2_CONFIG: Miprov2Config = miprov2ConfigSchema.parse(
  {},
);

/** Resolve GEPA knobs; top-level `iterations` is a deprecated alias. */
export function resolveGepaConfig(input: {
  gepa?: Partial<GepaConfig> | null;
  iterations?: number | null;
}): GepaConfig {
  return gepaConfigSchema.parse({
    ...DEFAULT_GEPA_CONFIG,
    ...(input.gepa ?? {}),
    ...(input.iterations != null && input.gepa?.iterations == null
      ? { iterations: input.iterations }
      : {}),
  });
}

/** Resolve MIPROv2 knobs; top-level `iterations` maps to `numTrials` when unset. */
export function resolveMiprov2Config(input: {
  miprov2?: Partial<Miprov2Config> | null;
  iterations?: number | null;
}): Miprov2Config {
  return miprov2ConfigSchema.parse({
    ...DEFAULT_MIPROV2_CONFIG,
    ...(input.miprov2 ?? {}),
    ...(input.iterations != null && input.miprov2?.numTrials == null
      ? { numTrials: input.iterations }
      : {}),
  });
}

/** Extract DeepEval-shaped score vectors from rich per-example scores. */
export function toParetoScores(
  scores: CreatePromptOptimizationReportInput["scores"],
): Record<string, number[]> {
  return Object.fromEntries(
    Object.entries(scores).map(([candidateId, rows]) => [
      candidateId,
      rows.map((row) => row.aggregate),
    ]),
  );
}
