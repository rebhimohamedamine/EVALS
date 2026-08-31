import { EvalClient } from "../../eval-client";
import { evalSuite } from "../../eval-runner";
import type { EvalCaseResult } from "../../types";
import { BirdTask } from "./bird-task";
import { loadBirdExamples } from "./bird-loader";
import { birdKeywordCoverage } from "./bird-scorer";
import type {
  BirdBenchmarkMeta,
  BirdBenchmarkOptions,
  BirdCaseResult,
  BirdDifficulty,
  BirdEvaluateOptions,
  BirdExample,
} from "./types";

const BIRD_PASS_THRESHOLD = 0.8;

function average(scores: number[]): number | null {
  if (scores.length === 0) return null;
  return scores.reduce((sum, value) => sum + value, 0) / scores.length;
}

export class BirdBenchmark {
  private readonly options: BirdBenchmarkOptions;
  private _results: BirdCaseResult[] = [];
  private _runId: string | null = null;
  private _meta: BirdBenchmarkMeta | null = null;

  constructor(options: BirdBenchmarkOptions = {}) {
    this.options = {
      variant: options.variant ?? "bird-mini",
      tasks: options.tasks ?? [],
      split: options.split,
      limit: options.limit,
      difficulty: options.difficulty ?? [],
      includeEvidence: options.includeEvidence ?? true,
    };
  }

  async evaluate(
    agentOrFactory:
      | ((input: string) => Promise<string>)
      | ((dbId: string) => (input: string) => Promise<string>),
    options: BirdEvaluateOptions = {},
  ): Promise<void> {
    const examples = await loadBirdExamples(this.options);
    const examplesById = new Map(
      examples.map((example) => [example.id, example]),
    );

    // Detect whether the caller passed a factory (arity-1 fn that returns a fn)
    // We do this by calling with a test dbId and checking the return type.
    // Simpler: ask the caller to wrap with BirdBenchmark.agentFactory().
    // We resolve per-case: if agentOrFactory returns a function, it's a factory.
    const resolveAgent = (() => {
      let _isFactory: boolean | null = null;
      return (dbId: string): ((input: string) => Promise<string>) => {
        if (_isFactory === null) {
          const probe = (agentOrFactory as (x: string) => unknown)(dbId);
          _isFactory = typeof probe === "function";
        }
        if (_isFactory) {
          return (
            agentOrFactory as (
              dbId: string,
            ) => (input: string) => Promise<string>
          )(dbId);
        }
        return agentOrFactory as (input: string) => Promise<string>;
      };
    })();

    const cases = examples.map((example) => ({
      id: example.id,
      input:
        this.options.includeEvidence && example.evidence
          ? `[Evidence: ${example.evidence}]\n\n${example.question}`
          : example.question,
      groundTruth: example.goldenSql,
      metadata: {
        benchmarkId: this.options.variant ?? "bird-mini",
        birdDbId: example.dbId,
        birdDifficulty: example.difficulty,
        birdQuestion: example.question,
        birdGoldenSql: example.goldenSql,
      },
      agent: resolveAgent(example.dbId),
      customMetrics: [
        {
          name: "bird_keyword_coverage",
          fn: (generatedOutput: string, groundTruth: string) =>
            birdKeywordCoverage(generatedOutput, groundTruth),
        },
      ],
    }));

    const datasetName =
      options.datasetName ?? `bird-${this.options.split ?? "mini_dev_sqlite"}`;
    const suiteResult = await evalSuite("BIRD Benchmark", {
      datasetName,
      baseUrl: options.baseUrl,
      projectId: options.projectId,
      agentVersion: options.agentVersion ?? "1.0.0",
      caseConcurrency: options.concurrency ?? 1,
      metrics: {
        sql: ["sql_normalized_match", "sql_syntax_valid", "column_mapping_f1"],
      },
      cases,
    });

    this._runId = suiteResult.runId;
    this._results = suiteResult.results.map((result) =>
      this.mapCaseResult(result, examplesById),
    );
    this._meta = {
      benchmarkId: this.options.variant ?? "bird-mini",
      split: this.options.split ?? "mini_dev_sqlite",
      tasks:
        this.options.tasks && this.options.tasks.length > 0
          ? this.options.tasks
          : Object.values(BirdTask),
      difficulty: this.options.difficulty ?? [],
      exampleCount: examples.length,
    };

    if (suiteResult.runId) {
      const client = new EvalClient(options.baseUrl ?? "http://localhost:4097");
      await client.patchBenchmarkMeta(suiteResult.runId, this._meta);
    }
  }

  get results(): BirdCaseResult[] {
    return this._results;
  }

  get runId(): string | null {
    return this._runId;
  }

  get overallScore(): number {
    const score = average(this._results.map((result) => result.score));
    return score ?? 0;
  }

  get taskScores(): Record<string, number> {
    const grouped = new Map<string, number[]>();
    for (const result of this._results) {
      const scores = grouped.get(result.dbId) ?? [];
      scores.push(result.score);
      grouped.set(result.dbId, scores);
    }
    return Object.fromEntries(
      Array.from(grouped.entries()).map(([dbId, scores]) => [
        dbId,
        average(scores) ?? 0,
      ]),
    );
  }

  get difficultyBreakdown(): Record<BirdDifficulty, number | null> {
    const grouped = new Map<BirdDifficulty, number[]>();
    for (const result of this._results) {
      if (!result.difficulty) continue;
      const scores = grouped.get(result.difficulty) ?? [];
      scores.push(result.score);
      grouped.set(result.difficulty, scores);
    }
    return {
      simple: average(grouped.get("simple") ?? []) ?? null,
      moderate: average(grouped.get("moderate") ?? []) ?? null,
      challenging: average(grouped.get("challenging") ?? []) ?? null,
    };
  }

  get benchmarkMeta(): BirdBenchmarkMeta | null {
    return this._meta;
  }

  private mapCaseResult(
    result: EvalCaseResult,
    examplesById: Map<string, BirdExample>,
  ): BirdCaseResult {
    const example = examplesById.get(result.id);
    if (!example) {
      throw new Error(
        `[BirdBenchmark] Missing example metadata for result "${result.id}".`,
      );
    }

    return {
      id: result.id,
      dbId: example.dbId,
      difficulty: example.difficulty,
      question: example.question,
      goldenSql: example.goldenSql,
      generatedOutput: result.generatedOutput,
      score: result.score,
      passed: result.score >= BIRD_PASS_THRESHOLD,
      metrics: result.metrics.map((metric) => ({
        name: metric.name,
        score: metric.score,
        passed: metric.passed,
        ...(metric.detail ? { detail: metric.detail } : {}),
      })),
      durationMs: result.durationMs ?? 0,
      ...(result.error ? { error: result.error } : {}),
    };
  }
}
