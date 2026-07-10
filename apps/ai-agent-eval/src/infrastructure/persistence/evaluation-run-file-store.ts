import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  DatasetExample,
  EvaluationResult,
  EvaluationRun,
  MetricResult,
} from "../../domain/evaluation";
import type { EvaluationArtifacts } from "../../domain/eval-architecture";
import { getDataDir } from "./json-file-store";

type EvaluationRunCaseFile = {
  runId: string;
  caseId: string;
  exampleId: string;
  resultId: string;
  benchmark: {
    id?: unknown;
    name?: unknown;
    split?: unknown;
    dbId?: unknown;
    task?: unknown;
  };
  input: unknown;
  golden: {
    output: string;
    sql?: unknown;
  };
  prediction: {
    output: string;
    sql?: unknown;
    finalAnswer?: unknown;
    rawOutput?: unknown;
  };
  artifacts: {
    rawResponsePath?: string;
    connectorResponsePath?: string;
    goldenSqlPath?: string;
    predictedSqlPath?: string;
    toolCallsPath?: string;
    extracted?: EvaluationArtifacts;
  };
  metrics: MetricResult[];
  score: number;
  passed: boolean;
  durationMs?: unknown;
  metadata: Record<string, unknown>;
  createdAt: Date;
};

function runRoot(runId: string): string {
  return join(getDataDir(), "evaluations", "runs", safePathPart(runId));
}

function fileExportEnabled(): boolean {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  };
  return runtime.process?.env?.["EVAL_RUN_FILE_EXPORT"] !== "false";
}

function safePathPart(value: string): string {
  return value
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 160) || "unknown";
}

function parseInput(input: string): unknown {
  try {
    return JSON.parse(input) as unknown;
  } catch {
    return { question: input };
  }
}

function metadataFor(result: EvaluationResult): Record<string, unknown> {
  return result.metadata && typeof result.metadata === "object"
    ? result.metadata
    : {};
}

function artifactsFor(result: EvaluationResult): EvaluationArtifacts {
  const metadata = metadataFor(result);
  const artifacts = metadata["artifacts"];
  return artifacts && typeof artifacts === "object"
    ? (artifacts as EvaluationArtifacts)
    : { rawResponse: result.agentOutput };
}

function caseIdFor(example: DatasetExample): string {
  const caseId = example.metadata?.["caseId"];
  return typeof caseId === "string" && caseId.trim()
    ? caseId
    : example.id;
}

function databaseIdFrom(metadata: Record<string, unknown>): unknown {
  return (
    metadata["spiderDbId"] ??
    metadata["birdDbId"] ??
    metadata["beaverDbId"] ??
    metadata["wikiSqlTableId"] ??
    metadata["spider2LiteDb"] ??
    metadata["benchmarkTask"]
  );
}

function questionFrom(example: DatasetExample): unknown {
  const metadata = example.metadata ?? {};
  return (
    metadata["spiderQuestion"] ??
    metadata["birdQuestion"] ??
    metadata["wikiSqlQuestion"] ??
    metadata["spider2LiteQuestion"] ??
    parseInput(example.input)
  );
}

function goldenSqlFrom(example: DatasetExample): unknown {
  const metadata = example.metadata ?? {};
  return (
    metadata["spiderGoldenSql"] ??
    metadata["birdGoldenSql"] ??
    metadata["birdGroundTruthSql"] ??
    metadata["wikiSqlGoldenSql"] ??
    metadata["spider2LiteGoldenSql"] ??
    example.goldenOutput
  );
}

function metricSummary(results: EvaluationResult[]) {
  const buckets = new Map<
    string,
    { category: string; count: number; pass: number; score: number }
  >();

  for (const result of results) {
    for (const metric of result.metrics) {
      const current = buckets.get(metric.metric) ?? {
        category: metric.category,
        count: 0,
        pass: 0,
        score: 0,
      };
      current.count += 1;
      current.pass += metric.passed ? 1 : 0;
      current.score += metric.score;
      buckets.set(metric.metric, current);
    }
  }

  return [...buckets.entries()]
    .map(([metric, bucket]) => ({
      metric,
      category: bucket.category,
      avgScore: bucket.count > 0 ? bucket.score / bucket.count : 0,
      passRate: bucket.count > 0 ? bucket.pass / bucket.count : 0,
    }))
    .sort((a, b) => a.metric.localeCompare(b.metric));
}

function caseScore(result: EvaluationResult): number {
  if (result.metrics.length === 0) return 0;
  return (
    result.metrics.reduce((sum, metric) => sum + metric.score, 0) /
    result.metrics.length
  );
}

function casePassed(result: EvaluationResult): boolean {
  return caseScore(result) >= 0.8;
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function writeText(path: string, value: unknown): Promise<void> {
  if (value === undefined || value === null) return;
  await writeFile(path, String(value), "utf8");
}

export async function writeEvaluationRunCaseFile(params: {
  run: EvaluationRun;
  example: DatasetExample;
  result: EvaluationResult;
}): Promise<void> {
  if (!fileExportEnabled()) return;

  const root = runRoot(params.run.id);
  const caseId = caseIdFor(params.example);
  const safeCaseId = safePathPart(caseId);
  const artifactsDir = join(root, "artifacts", safeCaseId);
  await mkdir(join(root, "cases"), { recursive: true });
  await mkdir(artifactsDir, { recursive: true });

  const metadata = metadataFor(params.result);
  const artifacts = artifactsFor(params.result);
  const goldenSql = goldenSqlFrom(params.example);
  const predictedSql = artifacts.sql;

  const artifactPaths = {
    rawResponsePath: `../artifacts/${safeCaseId}/raw-response.txt`,
    connectorResponsePath: metadata["connectorResponse"]
      ? `../artifacts/${safeCaseId}/connector-response.json`
      : undefined,
    goldenSqlPath: goldenSql ? `../artifacts/${safeCaseId}/golden.sql` : undefined,
    predictedSqlPath: predictedSql
      ? `../artifacts/${safeCaseId}/predicted.sql`
      : undefined,
    toolCallsPath: artifacts.toolCalls
      ? `../artifacts/${safeCaseId}/tool-calls.json`
      : undefined,
  };

  await writeText(join(artifactsDir, "raw-response.txt"), artifacts.rawResponse);
  if (metadata["connectorResponse"] !== undefined) {
    await writeJson(
      join(artifactsDir, "connector-response.json"),
      metadata["connectorResponse"],
    );
  }
  await writeText(join(artifactsDir, "golden.sql"), goldenSql);
  await writeText(join(artifactsDir, "predicted.sql"), predictedSql);
  if (artifacts.toolCalls !== undefined) {
    await writeJson(join(artifactsDir, "tool-calls.json"), artifacts.toolCalls);
  }

  const caseFile: EvaluationRunCaseFile = {
    runId: params.run.id,
    caseId,
    exampleId: params.example.id,
    resultId: params.result.id,
    benchmark: {
      id: metadata["benchmarkId"] ?? params.example.metadata?.["benchmarkId"],
      name:
        metadata["benchmarkName"] ?? params.example.metadata?.["benchmarkName"],
      split:
        metadata["benchmarkSplit"] ?? params.example.metadata?.["benchmarkSplit"],
      dbId: databaseIdFrom({
        ...(params.example.metadata ?? {}),
        ...metadata,
      }),
      task: metadata["benchmarkTask"] ?? params.example.metadata?.["benchmarkTask"],
    },
    input: {
      raw: params.example.input,
      question: questionFrom(params.example),
      parsed: parseInput(params.example.input),
    },
    golden: {
      output: params.example.goldenOutput,
      sql: goldenSql,
    },
    prediction: {
      output: params.result.agentOutput,
      sql: predictedSql,
      finalAnswer: artifacts.finalAnswer,
      rawOutput: artifacts.rawResponse,
    },
    artifacts: {
      ...artifactPaths,
      extracted: artifacts,
    },
    metrics: params.result.metrics,
    score: caseScore(params.result),
    passed: casePassed(params.result),
    durationMs: metadata["durationMs"],
    metadata: {
      ...(params.example.metadata ?? {}),
      ...metadata,
    },
    createdAt: params.result.createdAt,
  };

  await writeJson(join(root, "cases", `${safeCaseId}.json`), caseFile);
}

export async function writeEvaluationRunIndexFiles(params: {
  run: EvaluationRun;
  examples: DatasetExample[];
  results: EvaluationResult[];
}): Promise<void> {
  if (!fileExportEnabled()) return;

  const root = runRoot(params.run.id);
  await mkdir(root, { recursive: true });

  const exampleById = new Map(params.examples.map((example) => [example.id, example]));
  const passed = params.results.filter(casePassed).length;
  const avgScore =
    params.results.length > 0
      ? params.results.reduce((sum, result) => sum + caseScore(result), 0) /
        params.results.length
      : 0;

  await writeJson(join(root, "run.json"), {
    runId: params.run.id,
    datasetId: params.run.datasetId,
    agentVersion: params.run.agentVersion,
    agentUrl: params.run.agentUrl,
    metrics: params.run.metrics,
    status: params.run.status,
    errorMessage: params.run.errorMessage,
    createdAt: params.run.createdAt,
    startedAt: params.run.startedAt,
    completedAt: params.run.completedAt,
    caseCount: params.examples.length,
    resultCount: params.results.length,
  });

  await writeJson(join(root, "dataset.json"), {
    datasetId: params.run.datasetId,
    cases: params.examples.map((example) => {
      const caseId = caseIdFor(example);
      return {
        caseId,
        exampleId: example.id,
        benchmark: {
          id: example.metadata?.["benchmarkId"],
          name: example.metadata?.["benchmarkName"],
          split: example.metadata?.["benchmarkSplit"],
          dbId: databaseIdFrom(example.metadata ?? {}),
        },
        question: questionFrom(example),
        goldenSql: goldenSqlFrom(example),
        file: `cases/${safePathPart(caseId)}.json`,
      };
    }),
  });

  await writeJson(join(root, "summary.json"), {
    total: params.results.length,
    passed,
    failed: params.results.length - passed,
    avgScore,
    metrics: metricSummary(params.results),
    cases: params.results.map((result) => {
      const example = exampleById.get(result.exampleId);
      const caseId = example ? caseIdFor(example) : result.exampleId;
      return {
        caseId,
        exampleId: result.exampleId,
        resultId: result.id,
        score: caseScore(result),
        passed: casePassed(result),
        file: `cases/${safePathPart(caseId)}.json`,
      };
    }),
  });
}
