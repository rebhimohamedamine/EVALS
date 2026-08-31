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
  OptimizerModel,
  ScorePromptResult,
  ScorerDiagnosis,
} from "./types";
import type { Prompt } from "./prompt";
import type { ModuleId, PromptConfiguration } from "./prompt-configuration";
import { DEFAULT_MODULE_ID } from "./prompt-configuration";
import { meanOfAll } from "./utils";

type ScorerOptions = {
  dataset?: EvalDataset;
  goldens?: Golden[];
  builtInMetrics?: BuiltInMetricsConfig;
  customMetrics?: CustomMetric[];
  localMetrics?: Metric[];
  modelCallback: ModelCallback;
  asyncConfig?: AsyncConfig;
  evalConfig?: EvalConfig;
  optimizerModel?: OptimizerModel;
};

type PreparedDataset = {
  datasetId?: string;
  exampleIds: string[];
};

export class Scorer {
  private prepared?: PreparedDataset;
  optimizerModel?: OptimizerModel;

  constructor(private readonly options: ScorerOptions) {
    this.optimizerModel = options.optimizerModel;
  }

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
      const aggregate =
        Object.keys(scoresByMetric).length > 0
          ? meanOfAll(Object.values(scoresByMetric))
          : 0;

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
      aggregate: meanOfAll(scores.map((score) => score.aggregate)),
    };
  }

  async scorePareto(
    configuration: PromptConfiguration,
    dPareto: Golden[],
  ): Promise<number[]> {
    const prompt = pickPrompt(configuration);
    const result = await this.scorePrompt(configuration.id, prompt, dPareto);
    return result.scores.map((score) => score.aggregate);
  }

  async scoreMinibatch(
    configuration: PromptConfiguration,
    minibatch: Golden[],
  ): Promise<number> {
    if (minibatch.length === 0) return 0;
    const prompt = pickPrompt(configuration);
    const result = await this.scorePrompt(configuration.id, prompt, minibatch);
    return result.aggregate;
  }

  async getMinibatchFeedback(
    configuration: PromptConfiguration,
    _module: ModuleId,
    minibatch: Golden[],
  ): Promise<ScorerDiagnosis> {
    const prompt = pickPrompt(configuration);
    const result = await this.scorePrompt(configuration.id, prompt, minibatch);
    const blocks = result.scores.map((score) => {
      const metricLines = score.metrics
        .map(
          (metric) =>
            `- ${metric.name}: ${metric.score.toFixed(3)}${
              metric.passed === false
                ? " (fail)"
                : metric.passed
                  ? " (pass)"
                  : ""
            }${metric.detail ? ` — ${metric.detail}` : ""}`,
        )
        .join("\n");
      return [
        `Input: ${score.input}`,
        `Expected: ${score.expectedOutput ?? ""}`,
        `Actual: ${score.actualOutput}`,
        `Aggregate: ${score.aggregate.toFixed(3)}`,
        metricLines || "- (no metrics)",
      ].join("\n");
    });

    const evaluationResults = blocks.join("\n\n---\n\n");
    if (!this.optimizerModel) {
      const failures = result.scores
        .filter((score) => score.aggregate < 0.999)
        .map(
          (score) =>
            `Weak on "${score.input}" (score=${score.aggregate.toFixed(3)})`,
        )
        .join("; ");
      const successes = result.scores
        .filter((score) => score.aggregate >= 0.999)
        .map((score) => `Strong on "${score.input}"`)
        .join("; ");
      return {
        failures: failures || "No clear failures.",
        successes: successes || "No clear successes.",
        analysis:
          failures ||
          "Improve clarity and keep template variables like {{input}} unchanged.",
        results: blocks,
      };
    }

    const diagnosisRaw = await this.optimizerModel.generate(
      [
        "Diagnose this prompt's evaluation results.",
        "Return JSON only with keys: failures, successes, analysis (all strings).",
        "",
        "Current prompt:",
        prompt.toText(),
        "",
        "Evaluation results:",
        evaluationResults,
      ].join("\n"),
    );

    const parsed = parseDiagnosisJson(diagnosisRaw);
    return {
      failures: parsed.failures,
      successes: parsed.successes,
      analysis: parsed.analysis,
      results: blocks,
    };
  }

  async generate(prompt: Prompt, golden: Golden): Promise<string> {
    return this.options.modelCallback(prompt, golden);
  }

  async allMetricsPassed(prompt: Prompt, golden: Golden): Promise<boolean> {
    const result = await this.scorePrompt("bootstrap", prompt, [golden]);
    const row = result.scores[0];
    if (!row || row.metrics.length === 0)
      return row ? row.aggregate >= 0.8 : false;
    return row.metrics.every(
      (metric) => metric.passed !== false && metric.score >= 0.8,
    );
  }

  aggregate(scores: CandidateEvalScore[]): number {
    return meanOfAll(scores.map((score) => score.aggregate));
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
        ...(metric.component !== undefined
          ? { component: metric.component }
          : {}),
        ...(metric.kind !== undefined ? { kind: metric.kind } : {}),
        ...(metric.value !== undefined ? { value: metric.value } : {}),
        ...(metric.unit !== undefined ? { unit: metric.unit } : {}),
        ...(metric.labels !== undefined ? { labels: metric.labels } : {}),
      })),
    );
  }

  private async prepareBackendDataset(
    goldens: Golden[],
  ): Promise<PreparedDataset> {
    if (this.prepared) return this.prepared;

    const datasetName =
      this.options.evalConfig?.datasetName ??
      this.options.dataset?.name ??
      `prompt-optimizer-${new Date().toISOString()}`;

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

function pickPrompt(configuration: PromptConfiguration): Prompt {
  return (
    configuration.prompts[DEFAULT_MODULE_ID] ??
    Object.values(configuration.prompts)[0]!
  );
}

function parseDiagnosisJson(raw: string): {
  failures: string;
  successes: string;
  analysis: string;
} {
  const match = raw.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]) as Record<string, unknown>;
      return {
        failures: String(parsed.failures ?? ""),
        successes: String(parsed.successes ?? ""),
        analysis: String(parsed.analysis ?? raw.trim()),
      };
    } catch {
      // fall through
    }
  }
  return {
    failures: "",
    successes: "",
    analysis: raw.trim() || "Improve the prompt based on weak examples.",
  };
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
