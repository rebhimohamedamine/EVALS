import { EvalClient } from "../eval-client";
import type {
  BuiltInMetricsConfig,
  CustomMetric,
  InlineOutput,
  MetricScore,
} from "../types";
import type { EvalDataset, Golden } from "../eval-dataset";
import type {
  AsyncConfig,
  CandidateEvalScore,
  EvalConfig,
  Metric,
  ModelCallback,
  ScorePromptResult,
} from "./types";
import type { Prompt } from "./prompt";

type ScorerOptions = {
  dataset?: EvalDataset;
  goldens?: Golden[];
  builtInMetrics?: BuiltInMetricsConfig;
  customMetrics?: CustomMetric[];
  localMetrics?: Metric[];
  modelCallback: ModelCallback;
  asyncConfig?: AsyncConfig;
  evalConfig?: EvalConfig;
};

type PreparedDataset = {
  datasetId?: string;
  exampleIds: string[];
};

export class Scorer {
  private prepared?: PreparedDataset;

  constructor(private readonly options: ScorerOptions) {}

  async resolveGoldens(): Promise<Golden[]> {
    if (this.options.dataset) {
      if (this.options.evalConfig?.useBackend !== false) {
        await this.options.dataset.push({
          baseUrl: this.options.evalConfig?.baseUrl,
          projectId: this.options.evalConfig?.projectId,
        });
      }
      return this.options.dataset.pull({
        local: this.options.evalConfig?.useBackend === false,
        baseUrl: this.options.evalConfig?.baseUrl,
      });
    }
    return this.options.goldens ?? [];
  }

  async scorePrompt(
    candidateId: string,
    prompt: Prompt,
    goldens: Golden[],
  ): Promise<ScorePromptResult> {
    const outputs = await mapWithConcurrency(
      goldens,
      this.options.asyncConfig?.maxConcurrent ?? 1,
      async (golden, index) => {
        if (this.options.asyncConfig?.throttleMs) {
          await sleep(this.options.asyncConfig.throttleMs);
        }
        const actualOutput = await this.options.modelCallback(prompt, golden);
        return { golden, index, actualOutput };
      },
    );

    const localScores = await Promise.all(
      outputs.map(async (output) => {
        const metrics = await this.scoreLocalMetrics(
          output.golden,
          output.actualOutput,
        );
        return {
          golden: output.golden,
          index: output.index,
          actualOutput: output.actualOutput,
          metrics,
        };
      }),
    );

    const backendScores = await this.scoreBackendMetrics(goldens, outputs);
    const scores = localScores.map<CandidateEvalScore>((local, index) => {
      const backend = backendScores[index] ?? [];
      const metrics = [...backend, ...local.metrics];
      const scoresByMetric = Object.fromEntries(
        metrics.map((metric) => [metric.name, clampScore(metric.score)]),
      );
      const aggregate = mean(Object.values(scoresByMetric));

      return {
        goldenId: local.golden.id,
        goldenIndex: local.index,
        input: local.golden.input,
        expectedOutput: local.golden.groundTruth,
        actualOutput: local.actualOutput,
        scoresByMetric,
        aggregate,
        metrics,
      };
    });

    return {
      candidateId,
      scores,
      aggregate: mean(scores.map((score) => score.aggregate)),
    };
  }

  aggregate(scores: CandidateEvalScore[]): number {
    return mean(scores.map((score) => score.aggregate));
  }

  private async scoreLocalMetrics(
    golden: Golden,
    actualOutput: string,
  ): Promise<MetricScore[]> {
    const customMetrics = [
      ...(golden.customMetrics ?? []),
      ...(this.options.customMetrics ?? []),
    ];
    const customResults = await Promise.all(
      customMetrics.map(async (metric) => {
        try {
          const raw = await metric.fn(actualOutput, golden.groundTruth);
          const score = clampScore(typeof raw === "number" ? raw : raw.score);
          return {
            name: metric.name,
            category: "custom",
            score,
            passed: score >= 0.8,
            ...(typeof raw === "number" || !raw.detail
              ? {}
              : { detail: raw.detail }),
          } satisfies MetricScore;
        } catch (error) {
          return {
            name: metric.name,
            category: "custom",
            score: 0,
            passed: false,
            detail: error instanceof Error ? error.message : String(error),
          } satisfies MetricScore;
        }
      }),
    );

    const localMetrics = this.options.localMetrics ?? [];
    const localResults = await Promise.all(
      localMetrics.map(async (metric) => {
        try {
          const score = clampScore(
            await metric.score({
              input: golden.input,
              expected: golden.groundTruth,
              actual: actualOutput,
            }),
          );
          return {
            name: metric.name,
            category: "custom",
            score,
            passed: score >= 0.8,
          } satisfies MetricScore;
        } catch (error) {
          return {
            name: metric.name,
            category: "custom",
            score: 0,
            passed: false,
            detail: error instanceof Error ? error.message : String(error),
          } satisfies MetricScore;
        }
      }),
    );

    return [...customResults, ...localResults];
  }

  private async scoreBackendMetrics(
    goldens: Golden[],
    outputs: Array<{ golden: Golden; actualOutput: string }>,
  ): Promise<MetricScore[][]> {
    const metrics = this.options.builtInMetrics;
    if (!metrics || !hasBuiltInMetrics(metrics)) {
      return outputs.map(() => []);
    }
    if (this.options.evalConfig?.useBackend === false) {
      return outputs.map(() => []);
    }

    const prepared = await this.prepareBackendDataset(goldens);
    if (!prepared.datasetId || prepared.exampleIds.length === 0) {
      return outputs.map(() => []);
    }

    const client = new EvalClient(this.options.evalConfig?.baseUrl);
    const runId = await client.startRun({
      datasetId: prepared.datasetId,
      agentVersion:
        this.options.evalConfig?.agentVersion ??
        `prompt-optimizer-${new Date().toISOString()}`,
      metrics,
    });

    const inlineOutputs: InlineOutput[] = outputs.map((output, index) => ({
      exampleId: prepared.exampleIds[index]!,
      generatedOutput: output.actualOutput,
      customMetrics: [],
    }));

    const result = await client.executeInline(runId, inlineOutputs);
    return result.results.map((item) =>
      item.metrics.map((metric) => ({
        name:
          (metric as MetricScore & { metric?: string }).name ??
          (metric as MetricScore & { metric?: string }).metric ??
          "(unknown)",
        category: metric.category,
        score: clampScore(metric.score),
        passed: metric.passed,
        ...(metric.detail !== undefined ? { detail: metric.detail } : {}),
        ...(metric.level !== undefined ? { level: metric.level } : {}),
        ...(metric.component !== undefined ? { component: metric.component } : {}),
        ...(metric.kind !== undefined ? { kind: metric.kind } : {}),
        ...(metric.value !== undefined ? { value: metric.value } : {}),
        ...(metric.unit !== undefined ? { unit: metric.unit } : {}),
        ...(metric.labels !== undefined ? { labels: metric.labels } : {}),
      })),
    );
  }

  private async prepareBackendDataset(goldens: Golden[]): Promise<PreparedDataset> {
    if (this.prepared) return this.prepared;

    const datasetName =
      this.options.evalConfig?.datasetName ?? this.options.dataset?.name;
    if (!datasetName) {
      throw new Error(
        "[PromptOptimizer] Built-in metrics require dataset or evalConfig.datasetName",
      );
    }

    const client = new EvalClient(this.options.evalConfig?.baseUrl);
    const datasetId = await client.findOrCreateDataset(
      datasetName,
      this.options.dataset?.description ?? "Prompt optimizer dataset",
      this.options.evalConfig?.projectId,
      this.options.dataset?.sourceType,
      this.options.dataset?.sourceMetadata,
    );
    const exampleIds = await client.uploadExamples(
      datasetId,
      goldens.map((golden) => ({
        input: golden.input,
        groundTruth: golden.groundTruth,
        context: golden.context,
        helpers: golden.helpers,
        expectedTools: golden.expectedTools,
        metadata: {
          caseId: golden.id,
          ...(golden.metadata ?? {}),
        },
      })),
    );

    this.prepared = { datasetId, exampleIds };
    return this.prepared;
  }
}

function hasBuiltInMetrics(metrics: BuiltInMetricsConfig): boolean {
  return [
    metrics.sql,
    metrics.chart,
    metrics.tool,
    metrics.overall,
    metrics.span,
    metrics.trace,
    metrics.session,
  ].some((items) => (items?.length ?? 0) > 0);
}

function clampScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(1, score));
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const safeConcurrency = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array<R>(items.length);
  let cursor = 0;

  await Promise.all(
    Array.from({ length: safeConcurrency }, async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        results[index] = await worker(items[index]!, index);
      }
    }),
  );

  return results;
}
