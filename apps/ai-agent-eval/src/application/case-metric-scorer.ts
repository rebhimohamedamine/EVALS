import type {
  DatasetExample,
  EvalSessionEvidence,
  EvalTraceEvidence,
  EvaluationMetricsConfig,
  MetricResult,
} from "../domain/evaluation";
import type { EvaluationArtifacts } from "../domain/eval-architecture";
import { ExtractorRegistry } from "../domain/registries/extractor.registry";
import type { SqlExecutorPort } from "../domain/ports/sql-executor.port";
import { resolveRunConfig } from "./config-resolver";
import { executeResolvedMetrics } from "./metric-router";
import type { LLMJudgeClient } from "../domain/ports/llm-judge.port";
import {
  BIRD_METRIC_NAMES,
  type BirdMetricScorer,
} from "./bird-metric-scorer";
import { scoreLlmJudgedMetrics } from "./use-cases/score-llm-metrics";

export type ScoreCaseMetricsParams = {
  example: DatasetExample;
  goldenOutput: string;
  agentOutput: string;
  metrics: EvaluationMetricsConfig;
  artifactSource?: string;
  trace?: EvalTraceEvidence;
  session?: EvalSessionEvidence;
  metricPacks?: string[];
  profileId?: string;
  benchmarkId?: string;
  birdContext?: {
    candidate: unknown;
    normalizedInput: unknown;
    normalizedCase: unknown;
  };
};

export type ScoreCaseMetricsResult = {
  artifacts: EvaluationArtifacts;
  metrics: MetricResult[];
  birdContext?: Record<string, unknown>;
};

export class CaseMetricScorer {
  constructor(
    private readonly judgeClient?: LLMJudgeClient,
    private readonly sqlExecutor?: SqlExecutorPort,
    private readonly birdMetricScorer?: BirdMetricScorer,
  ) {}

  async score(params: ScoreCaseMetricsParams): Promise<ScoreCaseMetricsResult> {
    const artifactSource = params.artifactSource ?? params.agentOutput;
    const artifacts: EvaluationArtifacts = {
      rawResponse: artifactSource,
    };
    const config = resolveRunConfig({
      legacyMetrics: params.metrics,
      metricPacks: params.metricPacks,
      profileId: params.profileId,
      benchmarkId: params.benchmarkId,
    });

    for (const extractorId of config.extractors) {
      const extractor = ExtractorRegistry.get(extractorId);
      if (!extractor) continue;
      Object.assign(artifacts, extractor.extract(artifactSource));
    }

    const resolvedMetrics = await executeResolvedMetrics({
      goldenOutput: params.goldenOutput,
      agentOutput: params.agentOutput,
      legacyConfig: {
        ...config.metricConfig,
        trace: config.metricConfig.trace.filter(
          (metric) => !BIRD_METRIC_NAMES.has(metric),
        ),
      },
      artifacts,
      example: params.example,
      trace: params.trace,
      session: params.session,
      judgeClient: this.judgeClient,
      sqlExecutor: this.sqlExecutor,
    });
    const birdMetrics = this.birdMetricScorer
      ? await this.birdMetricScorer.score({
          config: config.metricConfig,
          candidate: params.birdContext?.candidate ?? artifactSource,
          normalizedInput:
            params.birdContext?.normalizedInput ?? params.example.input,
          normalizedCase:
            params.birdContext?.normalizedCase ?? params.example.metadata,
          expectedOutput: params.goldenOutput,
        })
      : { metrics: [], context: undefined };
    const judgedMetrics = await scoreLlmJudgedMetrics({
      metrics: [...resolvedMetrics, ...birdMetrics.metrics],
      judgeClient: this.judgeClient,
      example: params.example,
      goldenOutput: params.goldenOutput,
      agentOutput: params.agentOutput,
      trace: params.trace,
      session: params.session,
    });
    const metrics = judgedMetrics.filter(
      (metric) => metric.detail !== "No execution evidence supplied",
    );

    return {
      artifacts,
      metrics,
      ...(birdMetrics.metrics.length > 0
        ? { birdContext: birdMetrics.context }
        : {}),
    };
  }
}
