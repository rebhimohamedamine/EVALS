import { EvalClient } from "./eval-client";
import type { BuiltInMetricsConfig, CustomMetric, InlineOutput } from "./types";

export type RecomputeMetricsOptions = {
  baseUrl?: string;
  /** The prior run whose already-generated outputs should be rescored. */
  runId: string;
  /** Built-in metrics config to score with — replaces the prior run's config
   *  (not merged); scored server-side against each example's stored golden
   *  output, same as a normal run. */
  metrics: BuiltInMetricsConfig;
  /** Optional client-side metric functions run against each case's already-
   *  known agentOutput/groundTruth — no agent call, same shape as
   *  EvalCase.customMetrics. */
  customMetrics?: CustomMetric[];
};

export type RecomputeMetricsResult = {
  runId: string;
  datasetId: string;
  total: number;
};

/**
 * Rescore a prior run's already-generated outputs against a new or changed
 * metrics config, without re-invoking the agent. Starts a fresh run on the
 * SAME dataset as the prior run (so it's directly comparable via
 * `EvalClient.compareConversationVersions`-style tooling / `/runs/compare`)
 * and resubmits each case's stored `agentOutput` through `executeInline`,
 * where built-in metrics are computed server-side from the dataset's golden
 * output — exactly like a normal run, just skipping agent execution.
 */
export async function recomputeMetrics(
  options: RecomputeMetricsOptions,
): Promise<RecomputeMetricsResult> {
  const client = new EvalClient(options.baseUrl ?? "http://localhost:4097");

  const priorRun = await client.getRun(options.runId);
  const priorResults = await client.listResults(options.runId);
  if (priorResults.length === 0) {
    throw new Error(
      `[recomputeMetrics] Run "${options.runId}" has no stored results to rescore.`,
    );
  }

  const newRunId = await client.startRun({
    datasetId: priorRun.datasetId,
    agentVersion: priorRun.agentVersion,
    metrics: options.metrics,
  });

  const groundTruthByExampleId = options.customMetrics?.length
    ? await loadGroundTruthByExampleId(client, priorRun.datasetId)
    : new Map<string, string>();

  const outputs: InlineOutput[] = await Promise.all(
    priorResults.map(async (result) => {
      const customMetrics: NonNullable<InlineOutput["customMetrics"]> = [];
      for (const cm of options.customMetrics ?? []) {
        const groundTruth = groundTruthByExampleId.get(result.exampleId) ?? "";
        try {
          const raw = await cm.fn(result.agentOutput, groundTruth);
          const scoreValue = typeof raw === "number" ? raw : (raw?.score ?? 0);
          const score = Math.max(0, Math.min(1, scoreValue));
          const detail = typeof raw === "number" ? undefined : raw?.detail;
          customMetrics.push({
            name: cm.name,
            score,
            passed: score >= 0.8,
            ...(detail ? { detail } : {}),
          });
        } catch {
          customMetrics.push({
            name: cm.name,
            score: 0,
            passed: false,
            detail: "metric fn threw",
          });
        }
      }

      return {
        exampleId: result.exampleId,
        generatedOutput: result.agentOutput,
        metadata: result.metadata,
        customMetrics,
      };
    }),
  );

  await client.executeInline(newRunId, outputs);

  return {
    runId: newRunId,
    datasetId: priorRun.datasetId,
    total: outputs.length,
  };
}

async function loadGroundTruthByExampleId(
  client: EvalClient,
  datasetId: string,
): Promise<Map<string, string>> {
  const { examples } = await client.getDataset(datasetId);
  return new Map(
    examples.map((example) => [
      example.id,
      example.groundTruth ?? example.goldenOutput ?? "",
    ]),
  );
}
