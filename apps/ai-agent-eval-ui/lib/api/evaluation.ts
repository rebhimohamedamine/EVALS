import {
  getApiBaseUrl,
  withAuthHeaders,
  withForwardedSessionHeaders,
} from "@/lib/api/auth-headers";
import {
  ConversationDataset,
  ConversationExample,
  DatasetExample,
  EvalDataset,
} from "@/types/evaluation";
import type {
  CreateEvalConnectorInput,
  CreateEvalPipelineInput,
  EvalConnector,
  EvalPipeline,
  EvalPipelineRunRecord,
  RunEvalPipelineInput,
  RunEvalPipelineResult,
  TestEvalPipelineInput,
  TestEvalPipelineResult,
  TestEvalConnectorInput,
  TestEvalConnectorResult,
  UpdateEvalConnectorInput,
  UpdateEvalPipelineInput,
} from "@/types/nocode-pipeline";
import type { TestRunsResponse } from "@/types/evaluation-run-series";
import type {
  BenchmarkRunDetail,
  ConversationRunDetail,
  EvaluationRunDetail,
} from "@/types/evaluation-run-series";
import type { VersionComparisonResult } from "@/types/version-comparison";

type UnknownRecord = Record<string, unknown>;

function buildEvaluationApiUrl(
  path: string,
  query?: Record<string, string | number | undefined>,
) {
  const url = new URL(`/evaluation${path}`, `${getApiBaseUrl()}/`);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) {
        continue;
      }

      url.searchParams.set(key, String(value));
    }
  }

  return url.toString();
}

function buildDatasourceApiUrl(path: string) {
  return new URL(`/datasource${path}`, `${getApiBaseUrl()}/`).toString();
}

async function fetchEvaluationJson<T>(
  path: string,
  query?: Record<string, string | number | undefined>,
  // Server Components have no browser cookie jar (see auth-headers.ts) —
  // callers that must resolve the real signed-in caller's identity (not the
  // shared server API key) pass their own forwarded session cookie header
  // here, computed via lib/server/forwarded-session.ts at the page level.
  // Kept out of auth-headers.ts itself since this module is also bundled
  // for the browser, which can never import next/headers. Its presence is
  // also the signal to skip the shared-key fallback entirely (see below).
  extraHeaders?: HeadersInit,
  signal?: AbortSignal,
) {
  const response = await fetch(buildEvaluationApiUrl(path, query), {
    cache: "no-store",
    credentials: "include",
    signal,
    headers: extraHeaders
      ? withForwardedSessionHeaders(extraHeaders)
      : withAuthHeaders(),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Evaluation API request failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as T;
}

async function sendEvaluationJson<T>(
  path: string,
  options: {
    method: "POST" | "PATCH" | "DELETE";
    body: unknown;
    signal?: AbortSignal;
  },
) {
  const response = await fetch(buildEvaluationApiUrl(path), {
    method: options.method,
    credentials: "include",
    headers: withAuthHeaders({
      "Content-Type": "application/json",
    }),
    body: JSON.stringify(options.body),
    signal: options.signal,
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Evaluation API request failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as T;
}

export type LLMJudgeProvider =
  | "openai"
  | "anthropic"
  | "gemini"
  | "vertex"
  | "azure_openai"
  | "ollama"
  | "openai_compatible";

export type LLMJudgeIntegration = {
  id: string;
  projectId: string;
  name: string;
  provider: LLMJudgeProvider;
  config: {
    endpoint?: string;
    model: string;
    organization?: string;
    openaiProject?: string;
    apiVersion?: string;
    deployment?: string;
    googleProject?: string;
    location?: string;
    authMode?: "api_key" | "service_account" | "adc";
    headers?: Record<string, string>;
    catalogProvider?: string;
  };
  enabled: boolean;
  isDefault: boolean;
  hasApiKey: boolean;
  hasServiceAccount: boolean;
  createdAt: string;
  updatedAt: string;
};

export type LLMMetricRunInput = {
  projectId: string;
  integrationId?: string;
  model?: string;
  promptOverrides?: {
    systemPrompt?: string;
    criteriaByMetric?: Record<string, string>;
    rubricVersion?: string;
  };
  level: "span" | "trace" | "session";
  metrics: string[];
  items: Array<{
    id: string;
    spans?: Array<Record<string, unknown>>;
    goldenOutput?: string;
    agentOutput?: string;
    trace?: Record<string, unknown>;
    session?: Record<string, unknown>;
  }>;
};

export type LLMMetricEvaluationRun = {
  id: string;
  projectId: string;
  integrationId: string;
  provider: LLMJudgeProvider;
  model: string;
  level: "span" | "trace" | "session";
  metrics: string[];
  status:
    | "queued"
    | "running"
    | "completed"
    | "partially_completed"
    | "failed"
    | "cancelled";
  totalItems: number;
  completedItems: number;
  failedItems: number;
  estimatedCostUsd: number;
  actualCostUsd: number;
  items: Array<{
    id: string;
    status: "queued" | "running" | "completed" | "failed";
    metrics: ObservabilityMetricResult[];
    error?: string;
  }>;
};

export async function fetchLLMJudgeIntegrations(projectId?: string, extraHeaders?: HeadersInit) {
  const data = await fetchEvaluationJson<{
    integrations: LLMJudgeIntegration[];
  }>(
    "/llm-judge/integrations",
    projectId ? { projectId } : undefined,
    extraHeaders,
  );
  return data.integrations;
}

export async function saveLLMJudgeIntegration(
  input: {
    projectId: string;
    name: string;
    provider: LLMJudgeProvider;
    config: LLMJudgeIntegration["config"];
    credentials?: { apiKey?: string; serviceAccountJson?: string };
    enabled?: boolean;
    isDefault?: boolean;
  },
  id?: string,
) {
  return sendEvaluationJson<LLMJudgeIntegration>(
    id
      ? `/llm-judge/integrations/${encodeURIComponent(id)}`
      : "/llm-judge/integrations",
    { method: id ? "PATCH" : "POST", body: input },
  );
}

export async function deleteLLMJudgeIntegration(id: string) {
  return sendEvaluationJson<{ deleted: boolean }>(
    `/llm-judge/integrations/${encodeURIComponent(id)}`,
    { method: "DELETE", body: {} },
  );
}

export async function setDefaultLLMJudgeIntegration(id: string) {
  return sendEvaluationJson<{ updated: boolean }>(
    `/llm-judge/integrations/${encodeURIComponent(id)}/default`,
    { method: "POST", body: {} },
  );
}

export async function testLLMJudgeIntegration(id: string) {
  return sendEvaluationJson<{ ok: boolean; model: string }>(
    `/llm-judge/integrations/${encodeURIComponent(id)}/test`,
    { method: "POST", body: {} },
  );
}

export async function fetchLLMJudgeModels(id: string) {
  const data = await fetchEvaluationJson<{ models: string[] }>(
    `/llm-judge/integrations/${encodeURIComponent(id)}/models`,
  );
  return data.models;
}

export async function estimateLLMMetricRun(input: LLMMetricRunInput) {
  return sendEvaluationJson<{
    estimateId: string;
    integrationId: string;
    model: string;
    calls: number;
    estimatedPromptTokens: number;
    estimatedCompletionTokens: number;
    estimatedCostUsd: number;
    expiresAt: string;
  }>("/llm-judge/metric-runs/estimate", { method: "POST", body: input });
}

export async function createLLMMetricRun(
  input: LLMMetricRunInput & { estimateId: string },
) {
  return sendEvaluationJson<LLMMetricEvaluationRun>("/llm-judge/metric-runs", {
    method: "POST",
    body: input,
  });
}

export async function fetchLLMMetricRun(id: string) {
  return fetchEvaluationJson<LLMMetricEvaluationRun>(
    `/llm-judge/metric-runs/${encodeURIComponent(id)}`,
  );
}

async function fetchDatasourceJson<T>(
  path: string,
  extraHeaders?: HeadersInit,
) {
  const response = await fetch(buildDatasourceApiUrl(path), {
    cache: "no-store",
    credentials: "include",
    headers: extraHeaders
      ? withForwardedSessionHeaders(extraHeaders)
      : withAuthHeaders(),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Datasource API request failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as T;
}

type BenchmarkImportStreamMessage<T> =
  | { type: "heartbeat"; timestamp?: string }
  | {
      type: "progress";
      event?: {
        benchmark?: string;
        label?: string;
        percent?: number;
        current?: number;
        total?: number;
      };
    }
  | { type: "result"; ok: true; data: T }
  | { type: "result"; ok: false; error: string };

async function consumeBenchmarkImportStream<T>(
  response: Response,
  onProgress?: (event: {
    benchmark?: string;
    label?: string;
    percent?: number;
    current?: number;
    total?: number;
  }) => void,
): Promise<T> {
  const reader = response.body?.getReader();
  if (!reader) {
    return (await response.json()) as T;
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let result: T | undefined;

  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const message = JSON.parse(trimmed) as BenchmarkImportStreamMessage<T>;
    if (message.type === "progress" && message.event) {
      onProgress?.(message.event);
    }
    if (message.type === "result") {
      if (!message.ok) {
        throw new Error(message.error || "Benchmark import failed");
      }
      result = message.data;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      handleLine(line);
    }
  }

  if (buffer.trim()) {
    handleLine(buffer);
  }

  if (result === undefined) {
    throw new Error("Benchmark import stream ended without a result");
  }
  return result;
}

async function sendDatasourceJson<T>(
  path: string,
  options: {
    method: "POST";
    body: unknown;
    onProgress?: (event: {
      benchmark?: string;
      label?: string;
      percent?: number;
      current?: number;
      total?: number;
    }) => void;
    extraHeaders?: HeadersInit;
  },
) {
  const response = await fetch(buildDatasourceApiUrl(path), {
    method: options.method,
    credentials: "include",
    headers: options.extraHeaders
      ? withForwardedSessionHeaders({
          ...options.extraHeaders,
          "Content-Type": "application/json",
        })
      : withAuthHeaders({
          "Content-Type": "application/json",
        }),
    body: JSON.stringify(options.body),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Datasource API request failed (${response.status}): ${message}`,
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("ndjson")) {
    return consumeBenchmarkImportStream<T>(response, options.onProgress);
  }

  return (await response.json()) as T;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeMetadata(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function normalizeDatasetExample(value: unknown): DatasetExample | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = typeof value.id === "string" ? value.id : "";
  const datasetId = typeof value.datasetId === "string" ? value.datasetId : "";
  const input = typeof value.input === "string" ? value.input : "";
  const goldenOutput =
    typeof value.goldenOutput === "string"
      ? value.goldenOutput
      : typeof value.groundTruth === "string"
        ? value.groundTruth
        : "";
  const context = typeof value.context === "string" ? value.context : null;
  const createdAt = typeof value.createdAt === "string" ? value.createdAt : "";
  const versionId =
    typeof value.versionId === "string" ? value.versionId : null;

  return {
    id,
    datasetId,
    versionId,
    input,
    output: value.output ?? null,
    goldenOutput,
    groundTruth:
      typeof value.groundTruth === "string"
        ? value.groundTruth
        : typeof value.goldenOutput === "string"
          ? value.goldenOutput
          : "",
    context,
    metadata: normalizeMetadata(value.metadata),
    createdAt,
  };
}

function normalizeConversationExample(
  value: unknown,
): ConversationExample | null {
  if (!isRecord(value) || !Array.isArray(value.turns)) {
    return null;
  }

  return {
    id: typeof value.id === "string" ? value.id : "",
    datasetId: typeof value.datasetId === "string" ? value.datasetId : "",
    versionId: typeof value.versionId === "string" ? value.versionId : null,
    turns: value.turns
      .map((turn): ConversationExample["turns"][number] | null => {
        if (!isRecord(turn)) {
          return null;
        }

        const input =
          typeof turn.input === "string"
            ? turn.input
            : typeof turn.userMessage === "string"
              ? turn.userMessage
              : "";
        const groundTruth =
          typeof turn.groundTruth === "string"
            ? turn.groundTruth
            : typeof turn.goldenResponse === "string"
              ? turn.goldenResponse
              : "";

        return {
          input,
          groundTruth,
          output: turn.output ?? null,
          metadata: normalizeMetadata(turn.metadata),
        };
      })
      .filter(
        (turn): turn is ConversationExample["turns"][number] => turn !== null,
      ),
    metadata: normalizeMetadata(value.metadata),
    createdAt: typeof value.createdAt === "string" ? value.createdAt : "",
  };
}

export function isBirdBenchmarkDataset(dataset: EvalDataset) {
  return /bird/i.test(dataset.name) || /bird/i.test(dataset.description);
}

export function isBenchmarkDataset(dataset: EvalDataset) {
  return (
    dataset.sourceType === "benchmark" ||
    typeof dataset.sourceMetadata?.["benchmarkId"] === "string" ||
    /^benchmark[-_]/i.test(dataset.name) ||
    isBirdBenchmarkDataset(dataset)
  );
}

export type EvalBenchmarkDefinition = {
  id: string;
  name: string;
  dataset: string;
  defaultSplit: string;
  splits?: string[];
  tasks: string[];
  difficulty: string[];
  filters?: Array<{
    id: string;
    label: string;
    type: "select" | "multiselect" | "text";
    requestKey: string;
    options?: string[];
    defaultValue?: string;
    placeholder?: string;
  }>;
};

export async function fetchEvalBenchmarks(extraHeaders?: HeadersInit) {
  const data = await fetchDatasourceJson<{
    benchmarks: EvalBenchmarkDefinition[];
  }>("/benchmark", extraHeaders);

  return data.benchmarks;
}

export async function importEvalBenchmark(
  benchmarkId: string,
  input: {
    projectId?: string;
    datasetName?: string;
    dataset?: string;
    split?: string;
    task?: string;
    tasks?: string[];
    tableIds?: string[];
    databaseIds?: string[];
    difficulty?: string | string[];
    limit?: number;
    dataDir?: string;
    cacheDir?: string;
    download?: boolean;
    appendBenchmarkFile?: boolean;
  },
  onProgress?: (event: {
    benchmark?: string;
    label?: string;
    percent?: number;
    current?: number;
    total?: number;
  }) => void,
) {
  return sendDatasourceJson<{
    dataset: EvalDataset;
    imported: number;
    sourceMetadata: Record<string, unknown>;
  }>(`/benchmark/${encodeURIComponent(benchmarkId)}`, {
    method: "POST",
    body: input,
    onProgress,
  });
}

export async function fetchEvalDatasets(
  projectId?: string,
  extraHeaders?: HeadersInit,
  options?: { includeExampleCounts?: boolean },
) {
  const data = await fetchEvaluationJson<{ datasets: EvalDataset[] }>(
    "/datasets",
    {
      projectId,
      includeExampleCounts:
        options?.includeExampleCounts === false ? "false" : undefined,
    },
    extraHeaders,
  );

  return data.datasets;
}

export type TestRunsQuery = {
  type?: "single-turn" | "multi-turn" | "benchmark" | "all";
};

export async function fetchProjectTestRuns(
  projectId: string,
  query?: TestRunsQuery,
  extraHeaders?: HeadersInit,
) {
  return fetchEvaluationJson<TestRunsResponse>(
    "/test-runs",
    {
      projectId,
      type: query?.type,
    },
    extraHeaders,
  );
}

export type BenchmarkRunCasesQuery = {
  page?: number;
  pageSize?: number;
  search?: string;
  result?: "all" | "pass" | "fail";
  difficulty?: string;
};

export async function fetchBenchmarkRunDetail(
  runId: string,
  query?: BenchmarkRunCasesQuery,
  signal?: AbortSignal,
) {
  return fetchEvaluationJson<BenchmarkRunDetail>(
    `/benchmarks/runs/${encodeURIComponent(runId)}/detail`,
    {
      page: query?.page,
      pageSize: query?.pageSize,
      search: query?.search || undefined,
      result: query?.result === "all" ? undefined : query?.result,
      difficulty: query?.difficulty === "all" ? undefined : query?.difficulty,
    },
    undefined,
    signal,
  );
}

export async function fetchEvaluationRunDetail(
  runId: string,
  signal?: AbortSignal,
) {
  return fetchEvaluationJson<EvaluationRunDetail>(
    `/runs/${encodeURIComponent(runId)}/detail`,
    undefined,
    undefined,
    signal,
  );
}

export async function fetchConversationRunDetail(
  runId: string,
  signal?: AbortSignal,
) {
  return fetchEvaluationJson<ConversationRunDetail>(
    `/conversations/runs/${encodeURIComponent(runId)}/detail`,
    undefined,
    undefined,
    signal,
  );
}

export async function compareVersions(
  params:
    | { datasetName: string; versionA: string; versionB: string; metric?: string }
    | { runIdA: string; runIdB: string; metric?: string },
) {
  const { metric, ...rest } = params;
  return fetchEvaluationJson<VersionComparisonResult>("/runs/compare", {
    ...rest,
    ...(metric ? { metric } : {}),
  });
}

export async function rerunEvaluationCases(
  runId: string,
  exampleIds: string[],
) {
  return sendEvaluationJson<{ jobId: string; status: string; runId: string }>(
    `/runs/${encodeURIComponent(runId)}/rerun-cases`,
    {
      method: "POST",
      body: { exampleIds },
    },
  );
}

/** Marks a run "stopped" — for a run whose execution was interrupted
 *  externally (e.g. a client-executed benchmark script killed with
 *  Ctrl+C) and would otherwise show "running" forever. */
export async function stopEvaluationRun(runId: string) {
  return sendEvaluationJson<{ run: { id: string; status: string } }>(
    `/runs/${encodeURIComponent(runId)}/stop`,
    { method: "POST", body: undefined },
  );
}

/** Permanently deletes a single-turn / benchmark evaluation run (and cascaded results). */
export async function deleteEvaluationRun(runId: string) {
  return sendEvaluationJson<{ deleted: boolean; runId: string }>(
    `/runs/${encodeURIComponent(runId)}`,
    { method: "DELETE", body: undefined },
  );
}

export async function createEvalDataset(input: {
  projectId?: string;
  name: string;
  description?: string;
  sourceType?: "manual" | "synthetic" | "benchmark";
  sourceMetadata?: Record<string, unknown>;
}) {
  return sendEvaluationJson<EvalDataset>("/datasets", {
    method: "POST",
    body: input,
  });
}

export async function createConversationDataset(input: {
  projectId?: string;
  name: string;
  description?: string;
  sourceType?: "manual" | "synthetic" | "benchmark";
  sourceMetadata?: Record<string, unknown>;
}) {
  return sendEvaluationJson<ConversationDataset>("/conversations/datasets", {
    method: "POST",
    body: input,
  });
}

export async function addConversationExamplesToDataset(
  datasetId: string,
  examples: Array<{
    versionId?: string | null;
    turns: Array<{
      input: string;
      groundTruth: string;
      output?: unknown;
      metadata?: Record<string, unknown>;
    }>;
    metadata?: Record<string, unknown>;
  }>,
) {
  return sendEvaluationJson<{
    count: number;
    examples: ConversationExample[];
  }>(`/conversations/datasets/${encodeURIComponent(datasetId)}/examples`, {
    method: "POST",
    body: { examples },
  });
}

export async function addExamplesToDataset(
  datasetId: string,
  examples: Array<{
    input: string;
    output?: unknown;
    context?: string;
    goldenOutput: string;
    metadata?: Record<string, unknown>;
  }>,
) {
  return sendEvaluationJson<{
    count: number;
    examples: DatasetExample[];
  }>(`/datasets/${encodeURIComponent(datasetId)}/examples`, {
    method: "POST",
    body: { examples },
  });
}

/** Copies scored cases of a run into a dataset (existing, or created on the
 *  fly). Each example keeps the source case's input, expected output and
 *  metadata — including benchmark database paths — plus the run's actual
 *  output. */
export async function addRunCasesToDataset(input: {
  runId: string;
  /** Omit to copy every scored case of the run. */
  exampleIds?: string[];
  datasetId?: string;
  newDataset?: { projectId?: string; name: string; description?: string };
}) {
  return sendEvaluationJson<{
    dataset: EvalDataset;
    count: number;
    skippedExampleIds: string[];
  }>("/datasets/from-run-cases", {
    method: "POST",
    body: input,
  });
}

export async function createDatasetFromTraces(input: {
  projectId?: string;
  name: string;
  description?: string;
  examples: Array<{
    traceId: string;
    goldenOutput: string;
    metadata?: Record<string, string>;
  }>;
}) {
  return sendEvaluationJson<{
    dataset: EvalDataset;
    exampleCount: number;
  }>("/datasets/from-traces", {
    method: "POST",
    body: input,
  });
}

export async function evaluateTraces(input: {
  items: Array<{ traceId: string; goldenOutput?: string }>;
  metrics?: {
    overall: Array<
      "correctness" | "reasoning" | "efficiency" | "safety" | "tool_usage"
    >;
  };
}) {
  return sendEvaluationJson<{
    results: Array<{
      traceId: string;
      score: number;
      passed: boolean;
      metrics: Array<{
        metric:
          | "correctness"
          | "reasoning"
          | "efficiency"
          | "safety"
          | "tool_usage";
        score: number;
        passed: boolean;
        detail?: string;
      }>;
    }>;
    summary: { total: number; passed: number; avgScore: number };
  }>("/evaluate-traces", {
    method: "POST",
    body: input,
  });
}

export type ObservabilityMetricResult = {
  metric: string;
  score: number;
  passed: boolean;
  value?: number | string | boolean;
  unit?: "ms" | "usd" | "count" | "ratio" | "label";
  kind?: "score" | "measurement" | "classification";
  detail?: string;
  labels?: Record<string, string>;
  details?: Record<string, unknown>;
};

export async function computeObservabilityMetrics(
  input:
    | {
        projectId: string;
        level: "span";
        metrics: string[];
        items: Array<{ id: string; spans: Array<Record<string, unknown>> }>;
      }
    | {
        projectId: string;
        level: "trace";
        metrics: string[];
        items: Array<{
          id: string;
          goldenOutput?: string;
          agentOutput?: string;
          trace?: Record<string, unknown>;
        }>;
      }
    | {
        projectId: string;
        level: "session";
        metrics: string[];
        items: Array<{ id: string; session: Record<string, unknown> }>;
      },
) {
  return sendEvaluationJson<{
    results: Array<{ id: string; metrics: ObservabilityMetricResult[] }>;
  }>("/compute-observability-metrics", {
    method: "POST",
    body: input,
  });
}

export async function fetchObservabilityMetricResults(
  projectId: string,
  level: "span" | "trace" | "session",
  extraHeaders?: HeadersInit,
) {
  const data = await fetchEvaluationJson<{
    results: Array<{
      projectId: string;
      level: "span" | "trace" | "session";
      entityId: string;
      metrics: ObservabilityMetricResult[];
      updatedAt: string;
    }>;
  }>("/observability-metrics", { projectId, level }, extraHeaders);
  return data.results;
}

export async function fetchEvalDatasetWithExamples(
  id: string,
  extraHeaders?: HeadersInit,
  options?: { scope?: "current" | "all" },
) {
  const query =
    options?.scope === "current" ? { scope: "current" } : undefined;
  const data = await fetchEvaluationJson<{
    dataset: EvalDataset;
    examples: unknown[];
  }>(`/datasets/${encodeURIComponent(id)}`, query, extraHeaders);

  return {
    dataset: data.dataset,
    examples: data.examples
      .map((example) => normalizeDatasetExample(example))
      .filter((example): example is DatasetExample => example !== null),
  };
}

export async function fetchConversationDatasets(
  projectId?: string,
  extraHeaders?: HeadersInit,
  options?: { includeExampleCounts?: boolean },
) {
  const data = await fetchEvaluationJson<{ datasets: ConversationDataset[] }>(
    "/conversations/datasets",
    {
      projectId,
      includeExampleCounts:
        options?.includeExampleCounts === false ? "false" : undefined,
    },
    extraHeaders,
  );

  return data.datasets;
}

export async function fetchConversationDatasetWithExamples(
  id: string,
  extraHeaders?: HeadersInit,
  options?: { scope?: "current" | "all" },
) {
  const query =
    options?.scope === "current" ? { scope: "current" } : undefined;
  const data = await fetchEvaluationJson<{
    dataset: ConversationDataset;
    examples: unknown[];
  }>(`/conversations/datasets/${encodeURIComponent(id)}`, query, extraHeaders);

  return {
    dataset: data.dataset,
    examples: data.examples
      .map((example) => normalizeConversationExample(example))
      .filter((example): example is ConversationExample => example !== null),
  };
}

export async function fetchEvalConnectors(projectId?: string, extraHeaders?: HeadersInit) {
  const data = await fetchEvaluationJson<{ connectors: EvalConnector[] }>(
    "/connectors",
    {
      projectId,
    },
    extraHeaders,
  );

  return data.connectors;
}

export async function createEvalConnector(input: CreateEvalConnectorInput) {
  return sendEvaluationJson<EvalConnector>("/connectors", {
    method: "POST",
    body: input,
  });
}

export async function updateEvalConnector(
  connectorId: string,
  input: UpdateEvalConnectorInput,
) {
  return sendEvaluationJson<EvalConnector>(
    `/connectors/${encodeURIComponent(connectorId)}`,
    {
      method: "PATCH",
      body: input,
    },
  );
}

export async function testEvalConnector(
  connectorId: string,
  input: TestEvalConnectorInput,
) {
  return sendEvaluationJson<TestEvalConnectorResult>(
    `/connectors/${encodeURIComponent(connectorId)}/test`,
    {
      method: "POST",
      body: input,
    },
  );
}

export async function fetchEvalPipelines(projectId?: string, extraHeaders?: HeadersInit) {
  const data = await fetchEvaluationJson<{ pipelines: EvalPipeline[] }>(
    "/pipelines",
    {
      projectId,
    },
    extraHeaders,
  );

  return data.pipelines;
}

export async function createEvalPipeline(input: CreateEvalPipelineInput) {
  return sendEvaluationJson<EvalPipeline>("/pipelines", {
    method: "POST",
    body: input,
  });
}

export async function updateEvalPipeline(
  id: string,
  input: UpdateEvalPipelineInput,
) {
  return sendEvaluationJson<EvalPipeline>(
    `/pipelines/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: input,
    },
  );
}

export async function fetchEvalPipeline(id: string) {
  return fetchEvaluationJson<{
    pipeline: EvalPipeline;
    runs: EvalPipelineRunRecord[];
  }>(`/pipelines/${encodeURIComponent(id)}`);
}

export async function fetchEvalPipelineRuns(
  pipelineId?: string,
  extraHeaders?: HeadersInit,
) {
  const data = await fetchEvaluationJson<{ runs: EvalPipelineRunRecord[] }>(
    "/pipeline-runs",
    { pipelineId },
    extraHeaders,
  );

  return data.runs;
}

/** Batch fetch runs for many pipelines in one request (overview / activity). */
export async function fetchEvalPipelineRunsForPipelines(
  pipelineIds: string[],
  extraHeaders?: HeadersInit,
) {
  if (pipelineIds.length === 0) return [] as EvalPipelineRunRecord[];
  const data = await fetchEvaluationJson<{ runs: EvalPipelineRunRecord[] }>(
    "/pipeline-runs",
    { pipelineIds: pipelineIds.join(",") },
    extraHeaders,
  );
  return data.runs;
}

export async function fetchEvalPipelineRun(runId: string) {
  const data = await fetchEvaluationJson<{ run: EvalPipelineRunRecord }>(
    `/pipeline-runs/${encodeURIComponent(runId)}`,
  );
  return data.run;
}

export async function runEvalPipeline(
  pipelineId: string,
  input: RunEvalPipelineInput,
  options?: { signal?: AbortSignal },
) {
  const response = await fetch(
    buildEvaluationApiUrl(`/pipelines/${encodeURIComponent(pipelineId)}/run`),
    {
      method: "POST",
      credentials: "include",
      headers: withAuthHeaders({
        "Content-Type": "application/json",
      }),
      body: JSON.stringify(input),
      signal: options?.signal,
    },
  );

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Evaluation API request failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as RunEvalPipelineResult;
}

export type RunEvalPipelineStreamEvent =
  | {
      type: "node";
      nodeId: string;
      status: "running" | "success" | "error";
      port?: "default" | "loop" | "done";
      output?: unknown;
      exampleId?: string;
      iteration?: {
        index: number;
        total: number;
        caseId?: string;
      };
      error?: string;
    }
  | { type: "result"; result: RunEvalPipelineResult }
  | { type: "error"; error: string; status?: number }
  | { type: "heartbeat"; at: string }
  | { type: "stopped"; processed: number };

export async function runEvalPipelineStream(
  pipelineId: string,
  input: RunEvalPipelineInput,
  onEvent: (event: RunEvalPipelineStreamEvent) => void,
  options?: { signal?: AbortSignal },
) {
  const response = await fetch(
    buildEvaluationApiUrl(`/pipelines/${encodeURIComponent(pipelineId)}/run`, {
      stream: "1",
    }),
    {
      method: "POST",
      credentials: "include",
      headers: withAuthHeaders({
        "Content-Type": "application/json",
      }),
      body: JSON.stringify(input),
      signal: options?.signal,
    },
  );

  if (!response.ok || !response.body) {
    const message = await response.text();
    throw new Error(
      `Evaluation API request failed (${response.status}): ${message}`,
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: RunEvalPipelineResult | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const event = JSON.parse(trimmed) as RunEvalPipelineStreamEvent;
      onEvent(event);
      if (event.type === "result") finalResult = event.result;
      if (event.type === "error") {
        throw new Error(event.error);
      }
    }
  }

  const trailing = buffer.trim();
  if (trailing) {
    const event = JSON.parse(trailing) as RunEvalPipelineStreamEvent;
    onEvent(event);
    if (event.type === "result") finalResult = event.result;
    if (event.type === "error") throw new Error(event.error);
  }

  if (!finalResult) throw new Error("Workflow stream ended without a result.");
  return finalResult;
}

export async function testEvalPipeline(
  input: TestEvalPipelineInput,
  options?: { signal?: AbortSignal },
) {
  return sendEvaluationJson<TestEvalPipelineResult>("/pipelines/test", {
    method: "POST",
    body: input,
    signal: options?.signal,
  });
}
