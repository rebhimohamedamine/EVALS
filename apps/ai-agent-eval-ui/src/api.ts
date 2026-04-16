import type { TraceDetail, TraceListResponse } from './types';

const API_BASE = import.meta.env.VITE_TRACING_API_BASE ?? '/dashboard/api';
const EVAL_BASE = '/evaluation';

// ─── Client-side cache (mirrors backend TTL) ──────────────────────────────────
// 60 s matches DASHBOARD_CACHE_TTL_MS default; changing either should keep them in sync.
const TRACE_CACHE_TTL_MS = 60_000;

type CacheEntry<T> = {
  value: T;
  /** Timestamp after which the entry is considered stale. */
  expiresAt: number;
};

const traceListCache = new Map<string, CacheEntry<TraceListResponse>>();
const traceDetailCache = new Map<string, CacheEntry<TraceDetail>>();
const inFlightList = new Map<string, Promise<TraceListResponse>>();
const inFlightDetail = new Map<string, Promise<TraceDetail>>();

/** Returns cached value regardless of freshness (used as stale fallback). */
function getStale<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  return cache.get(key)?.value ?? null;
}

function getCached<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    // Leave the entry — it becomes stale fallback for error recovery.
    return null;
  }
  return entry.value;
}

function setCached<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T): void {
  cache.set(key, { value, expiresAt: Date.now() + TRACE_CACHE_TTL_MS });
}

/** Force the next fetchTraces() call to hit the network, ignoring the cache. */
export function invalidateTraceListCache(): void {
  traceListCache.clear();
}

export async function fetchTraces(
  lookback: string,
  limit: number,
  projectId?: string,
) {
  const scopedProject = projectId?.trim() || 'all-projects';
  const key = `${lookback}:${limit}:${scopedProject}`;
  const cached = getCached(traceListCache, key);
  if (cached) {
    return cached;
  }

  const pending = inFlightList.get(key);
  if (pending) {
    return pending;
  }

  const request = (async () => {
    try {
      const params = new URLSearchParams({
        lookback,
        limit: String(limit),
      });
      if (projectId && projectId.trim().length > 0) {
        params.set('projectId', projectId.trim());
      }
      const res = await fetch(`${API_BASE}/traces?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`Server ${res.status}`);
      }
      const payload = (await res.json()) as TraceListResponse;
      setCached(traceListCache, key, payload);
      return payload;
    } catch (err) {
      // Return stale data so the UI doesn't blank out on a transient error.
      const stale = getStale(traceListCache, key);
      if (stale) return stale;
      throw err;
    }
  })();

  inFlightList.set(key, request);
  try {
    return await request;
  } finally {
    inFlightList.delete(key);
  }
}

export type DashboardProject = {
  projectId: string;
  name: string;
  traceCount: number;
  lastActive: string | null;
};

export async function fetchDashboardProjects(lookback = 'all', limit = 2000) {
  const params = new URLSearchParams({
    lookback,
    limit: String(limit),
  });
  const res = await fetch(`${API_BASE}/projects?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Server ${res.status}`);
  }
  return (await res.json()) as { projects: DashboardProject[] };
}

export async function createDashboardProject(input: {
  projectId?: string;
  name: string;
  description?: string;
}) {
  const res = await fetch(`${API_BASE}/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    projectId?: string;
    name?: string;
    updatedAt?: string;
  };
  if (!res.ok) {
    throw new Error(body.error ?? `Server ${res.status}`);
  }
  return body;
}

export async function deleteDashboardProject(projectId: string) {
  const res = await fetch(`${API_BASE}/projects/${encodeURIComponent(projectId)}`, {
    method: 'DELETE',
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    ok?: boolean;
    projectId?: string;
    deleted?: boolean;
  };
  if (!res.ok) {
    throw new Error(body.error ?? `Server ${res.status}`);
  }
  return body;
}

export async function fetchTrace(traceId: string) {
  const cached = getCached(traceDetailCache, traceId);
  if (cached) {
    return cached;
  }

  const pending = inFlightDetail.get(traceId);
  if (pending) {
    return pending;
  }

  const request = (async () => {
    try {
      const res = await fetch(`${API_BASE}/traces/${traceId}`);
      if (!res.ok) {
        throw new Error(`Server ${res.status}`);
      }
      const payload = (await res.json()) as TraceDetail;
      setCached(traceDetailCache, traceId, payload);
      return payload;
    } catch (err) {
      const stale = getStale(traceDetailCache, traceId);
      if (stale) return stale;
      throw err;
    }
  })();

  inFlightDetail.set(traceId, request);
  try {
    return await request;
  } finally {
    inFlightDetail.delete(traceId);
  }
}

export type DbHealthResponse = {
  status: string;
  service?: string;
  storageMode?: string;
  database?: {
    configured?: boolean;
    reachable?: boolean;
    message?: string;
    error?: string;
    tables?: {
      evalDatasets?: boolean;
      conversationDatasets?: boolean;
      evalProjects?: boolean;
    };
    features?: {
      evalDatasetProjectScope?: boolean;
      conversationDatasetProjectScope?: boolean;
    };
  };
};

export async function fetchDbHealth(): Promise<DbHealthResponse> {
  const res = await fetch('/health/db');
  const body = (await res.json().catch(() => ({ status: 'error' }))) as DbHealthResponse;
  return body;
}

// ─── Evaluation API ──────────────────────────────────────────────────────────

export type EvaluationMetricsConfig = {
  sql:     string[];
  chart:   string[];
  tool:    string[];
  overall: string[];
};

export type EvalDataset = { id: string; projectId: string; name: string; description: string; createdAt: string; updatedAt: string };
export type EvalRun = { id: string; datasetId: string; agentVersion: string; agentUrl: string; metrics: EvaluationMetricsConfig; status: string; errorMessage?: string; createdAt: string; startedAt?: string; completedAt?: string };
export type EvalRunSummary = {
  runId: string;
  datasetId: string;
  agentVersion: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  avgScore: number;
  categoryAvgScores: Record<string, number>;
  categoryPassRates: Record<string, number>;
  overallMetricAvgScores: Record<string, number>;
  overallMetricPassRates: Record<string, number>;
};
export type EvalMetricResult = { metric: string; category: string; score: number; passed: boolean; detail?: string };
export type EvalResult = { id: string; runId: string; exampleId: string; agentOutput: string; metrics: EvalMetricResult[]; createdAt: string };
export type BenchmarkMeta = {
  benchmarkId: 'bird';
  split: string;
  tasks: string[];
  difficulty: string[];
  exampleCount: number;
};
export type BenchmarkRun = {
  id: string;
  datasetId: string;
  datasetName: string;
  projectId: string;
  agentVersion: string;
  status: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  benchmarkMeta: BenchmarkMeta | null;
};
export type DatasetQualityIssue = {
  severity: 'error' | 'warning';
  code: string;
  message: string;
};
export type EvalRunPreflightReport = {
  totalExamples: number;
  minExamplesRequired: number;
  relevantExamples: number;
  relevanceRatio: number;
  scorableExamples: number;
  scorableRatio: number;
  examplesWithDatasourceHint: number;
  datasourceCoverageRatio: number;
  issues: DatasetQualityIssue[];
  ok: boolean;
};

async function evalFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${EVAL_BASE}${path}`, { headers: { 'Content-Type': 'application/json' }, ...init });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error ?? `Server ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const createDataset = (name: string, description: string, projectId?: string) =>
  evalFetch<EvalDataset>('/datasets', {
    method: 'POST',
    body: JSON.stringify({ name, description, ...(projectId ? { projectId } : {}) }),
  });

export const listDatasets = (projectId?: string) =>
  evalFetch<{ datasets: EvalDataset[] }>(
    `/datasets${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`,
  );

export const uploadExamples = (datasetId: string, examples: Array<{ input: string; goldenOutput: string; context?: string }>) =>
  evalFetch<{ count: number }>(`/datasets/${datasetId}/examples`, { method: 'POST', body: JSON.stringify({ examples }) });

export const startEvalRun = (datasetId: string, agentUrl: string, agentVersion: string, metrics: Partial<EvaluationMetricsConfig>) =>
  evalFetch<EvalRun>('/runs', { method: 'POST', body: JSON.stringify({ datasetId, agentUrl, agentVersion, metrics }) });

export async function preflightEvalRun(
  datasetId: string,
  agentUrl: string,
  agentVersion: string,
  metrics: Partial<EvaluationMetricsConfig>,
) {
  const res = await fetch(`${EVAL_BASE}/runs/preflight`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ datasetId, agentUrl, agentVersion, metrics }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    report?: EvalRunPreflightReport;
  };
  if (!res.ok && !body.report) {
    throw new Error(body.error ?? `Server ${res.status}`);
  }
  if (!body.report) {
    throw new Error('Preflight report was not returned by the server');
  }
  return body.report;
}

export async function getDatasetQuality(
  datasetId: string,
  metrics?: Partial<EvaluationMetricsConfig>,
) {
  const res = await fetch(`${EVAL_BASE}/datasets/${encodeURIComponent(datasetId)}/quality`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ metrics }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    totalExamples?: number;
    minExamplesRequired?: number;
    relevantExamples?: number;
    relevanceRatio?: number;
    scorableExamples?: number;
    scorableRatio?: number;
    examplesWithDatasourceHint?: number;
    datasourceCoverageRatio?: number;
    issues?: DatasetQualityIssue[];
    ok?: boolean;
  };
  if (!res.ok) {
    throw new Error(body.error ?? `Server ${res.status}`);
  }
  return body as EvalRunPreflightReport;
}

export type ExecuteEvalRunResponse = {
  runId: string;
  total: number;
  completed: number;
  failed: number;
};

export const executeEvalRun = (runId: string) =>
  evalFetch<ExecuteEvalRunResponse>(`/runs/${runId}/execute`, { method: 'POST' });

export const getEvalRun = (runId: string) =>
  evalFetch<EvalRun>(`/runs/${runId}`);

export const getEvalResults = (runId: string) =>
  evalFetch<{ results: EvalResult[] }>(`/runs/${runId}/results`);

export const fetchBenchmarkMeta = (runId: string) =>
  evalFetch<{ benchmarkMeta: BenchmarkMeta | null }>(
    `/runs/${runId}/benchmark-meta`,
  );

export const listBenchmarkRuns = (params?: {
  projectId?: string;
  benchmarkId?: string;
  datasetName?: string;
}) => {
  const query = new URLSearchParams();
  if (params?.projectId) query.set('projectId', params.projectId);
  if (params?.benchmarkId) query.set('benchmarkId', params.benchmarkId);
  if (params?.datasetName) query.set('datasetName', params.datasetName);
  const suffix = query.size > 0 ? `?${query.toString()}` : '';
  return evalFetch<{ runs: BenchmarkRun[] }>(`/benchmarks/runs${suffix}`);
};

export type TraceDatasetExample = {
  traceId: string;
  goldenOutput: string;
  metadata?: Record<string, string>;
};

export const createDatasetFromTraces = (
  name: string,
  description: string,
  examples: TraceDatasetExample[],
) =>
  evalFetch<{ dataset: EvalDataset; exampleCount: number }>('/datasets/from-traces', {
    method: 'POST',
    body: JSON.stringify({ name, description, examples }),
  });

export type TraceEvalMetricResult = { metric: string; category: string; score: number; passed: boolean; detail?: string };
export type TraceEvalResult = {
  traceId: string;
  inputPreview: string;
  agentOutput: string;
  goldenOutput: string;
  metrics: TraceEvalMetricResult[];
  score: number;
  passed: boolean;
  error?: string;
};
export type EvaluateTracesDirectlyResponse = {
  results: TraceEvalResult[];
  summary: { total: number; passed: number; avgScore: number };
};

export type TraceEvalItem = {
  traceId: string;
  goldenOutput?: string;
};

export type TraceEvalMetricName =
  | 'correctness'
  | 'reasoning'
  | 'efficiency'
  | 'safety'
  | 'tool_usage';

export type TraceEvaluationMetricsConfig = {
  overall: TraceEvalMetricName[];
};

export const evaluateTracesDirectly = (
  items: TraceEvalItem[],
  metrics: Partial<TraceEvaluationMetricsConfig> = {},
) =>
  evalFetch<EvaluateTracesDirectlyResponse>('/evaluate-traces', {
    method: 'POST',
    body: JSON.stringify({ items, metrics }),
  });

export const fetchTraceEval = (traceId: string) =>
  evalFetch<{ result: TraceEvalResult | null }>(`/traces/${traceId}/eval`);

// ─── LLM Judge API ─────────────────────────────────────────────────────────────

export type JudgeMetric = {
  metricName: string;
  score: number;
  label: string | null;
  reason: string | null;
  details: Record<string, unknown> | null;
};

export type JudgeInteractionRow = {
  id: string; // evaluation row id
  interactionId: string;
  createdAt: string;
  taskType: string;
  env: string;
  app: string;
  agentName: string;
  agentVersion: string;
  modelName: string;
  modelVersion: string | null;
  judgeModel: string;
  overallScore: number;
  overallConfidence: number | null;
};

export type JudgeInteractionDetail = {
  interactionId: string;
  createdAt: string;
  taskType: string;
  env: string;
  app: string;
  agentName: string;
  agentVersion: string;
  modelName: string;
  modelVersion: string | null;
  rubricId: string;
  rubricVersion: string;
  judgeModel: string;
  systemPrompt: string;
  userPrompt: string;
  metrics: JudgeMetric[];
  overallConfidence: number | null;
  rawResponse: unknown;
};

export type JudgeFilters = {
  taskType?: string;
  env?: string;
  app?: string;
  agent?: string;
  model?: string;
  judgeModel?: string;
  from?: string;
  to?: string;
  metricName?: string;
  metricOp?: 'lt' | 'lte' | 'gt' | 'gte' | 'eq';
  metricThreshold?: number;
  sortBy?: 'created_at' | 'overall_score' | 'overall_confidence';
  sortDir?: 'asc' | 'desc';
};

function buildJudgeQuery(params: Record<string, string | number | undefined>) {
  const usp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== '') usp.set(k, String(v));
  });
  const qs = usp.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchJudgeInteractions(filters: JudgeFilters) {
  const qs = buildJudgeQuery({
    task_type: filters.taskType,
    env: filters.env,
    app: filters.app,
    agent: filters.agent,
    model: filters.model,
    judge_model: filters.judgeModel,
    from: filters.from,
    to: filters.to,
    metric_name: filters.metricName,
    metric_op: filters.metricOp,
    metric_threshold: filters.metricThreshold,
    sort_by: filters.sortBy,
    sort_dir: filters.sortDir,
  });
  return evalFetch<{ rows: JudgeInteractionRow[] }>(`/llm-judge/interactions${qs}`);
}

export async function fetchJudgeInteractionDetail(interactionId: string) {
  return evalFetch<{ detail: JudgeInteractionDetail }>(
    `/llm-judge/interactions/${encodeURIComponent(interactionId)}`,
  );
}

export async function bulkDeleteJudgeEvals(ids: string[]) {
  return evalFetch<{ deleted: number }>(`/llm-judge/evaluations/bulk-delete`, {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
}

// ─── Datasets page ───────────────────────────────────────────────────────────

export type DatasetExample = {
  id: string;
  input: string;
  goldenOutput: string;
  groundTruth?: string;
  context: string | null;
  metadata: Record<string, string>;
  createdAt: string;
};

type RawDatasetExample = Omit<DatasetExample, 'goldenOutput'> & {
  goldenOutput?: string | null;
  groundTruth?: string | null;
};

function normalizeDatasetExample(example: RawDatasetExample): DatasetExample {
  return {
    ...example,
    goldenOutput: example.goldenOutput ?? example.groundTruth ?? '',
    groundTruth: example.groundTruth ?? example.goldenOutput ?? '',
  };
}

export const getDatasetWithExamples = async (id: string) => {
  const payload = await evalFetch<{
    dataset: EvalDataset;
    examples: RawDatasetExample[];
  }>(`/datasets/${id}`);

  return {
    ...payload,
    examples: payload.examples.map(normalizeDatasetExample),
  };
};

export const listRunsForDataset = (datasetId: string) =>
  evalFetch<{ runs: EvalRun[] }>(`/runs?datasetId=${encodeURIComponent(datasetId)}`);

export const listRunSummariesForDataset = (datasetId: string, limit = 6) =>
  evalFetch<{ summaries: EvalRunSummary[] }>(
    `/runs/summaries?datasetId=${encodeURIComponent(datasetId)}&limit=${encodeURIComponent(String(limit))}`,
  );

export const listRunSummaries = (limit = 12, datasetId?: string, projectId?: string) =>
  evalFetch<{ summaries: EvalRunSummary[] }>(
    `/runs/summaries?limit=${encodeURIComponent(String(limit))}${
      datasetId ? `&datasetId=${encodeURIComponent(datasetId)}` : ''
    }${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ''}`,
  );

// ─── Version comparison ───────────────────────────────────────────────────────

export type CaseDiff = {
  exampleId: string;
  caseId: string | null;
  input: string | null;
  goldenOutput: string | null;
  agentOutputA: string | null;
  agentOutputB: string | null;
  scoreA: number;
  scoreB: number;
  delta: number;
  status: 'improved' | 'regressed' | 'unchanged';
  metricsA: EvalMetricResult[];
  metricsB: EvalMetricResult[];
};

export type VersionComparisonResult = {
  dataset: { id: string; name: string };
  versionA: { runId: string; agentVersion: string; completedAt: string | null };
  versionB: { runId: string; agentVersion: string; completedAt: string | null };
  summary: {
    improved: number;
    regressed: number;
    unchanged: number;
    avgScoreA: number;
    avgScoreB: number;
    avgDelta: number;
  };
  cases: CaseDiff[];
};

export const compareVersions = (datasetName: string, versionA: string, versionB: string) =>
  evalFetch<VersionComparisonResult>(
    `/runs/compare?datasetName=${encodeURIComponent(datasetName)}&versionA=${encodeURIComponent(versionA)}&versionB=${encodeURIComponent(versionB)}`
  );

// ─── Conversation Evaluation API ─────────────────────────────────────────────

export type ConversationMetricName =
  | 'context_retention'
  | 'conversation_coherence'
  | 'task_completion'
  | 'turn_consistency'
  | 'no_contradictions'
  | 'length_efficiency';

export type ConversationDataset = {
  id: string;
  projectId: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
};

export type ConversationTurn = {
  userMessage: string;
  goldenResponse: string | null;
};

export type ConversationExample = {
  id: string;
  datasetId: string;
  turns: ConversationTurn[];
  metadata: Record<string, string>;
  createdAt: string;
};

export type ConversationEvalRun = {
  id: string;
  datasetId: string;
  agentVersion: string;
  perTurnMetrics: EvaluationMetricsConfig;
  conversationMetrics: ConversationMetricName[];
  status: string;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
};

export type ConversationEvalRunSummary = {
  runId: string;
  datasetId: string;
  agentVersion: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  totalConversations: number;
  passedConversations: number;
  failedConversations: number;
  passRate: number;
  avgScore: number;
  avgTurns: number;
  turnCategoryAvgScores: Record<string, number>;
  turnCategoryPassRates: Record<string, number>;
  conversationMetricAvgScores: Record<string, number>;
  conversationMetricPassRates: Record<string, number>;
};

export type ConversationMetricResult = {
  metric: string;
  score: number;
  passed: boolean;
  detail?: string;
};

export type ConversationTurnMetricResult = {
  metric: string;
  category: string;
  score: number;
  passed: boolean;
  detail?: string;
};

export type ConversationTurnResult = {
  turnIndex: number;
  userMessage: string;
  agentResponse: string;
  goldenResponse: string | null;
  turnMetrics: ConversationTurnMetricResult[];
  turnScore: number;
  durationMs: number;
  error?: string;
};

export type ConversationEvalResult = {
  id: string;
  runId: string;
  exampleId: string;
  turns: ConversationTurnResult[];
  conversationMetrics: ConversationMetricResult[];
  overallScore: number;
  passed: boolean;
  error?: string;
  createdAt: string;
};

export type ConversationCaseDiff = {
  exampleId: string;
  caseId: string | null;
  turnsA: ConversationTurnResult[];
  turnsB: ConversationTurnResult[];
  scoreA: number;
  scoreB: number;
  delta: number;
  status: 'improved' | 'regressed' | 'unchanged';
  conversationMetricsA: ConversationMetricResult[];
  conversationMetricsB: ConversationMetricResult[];
};

export type ConversationVersionComparisonResult = {
  dataset: { id: string; name: string };
  versionA: { runId: string; agentVersion: string; completedAt: string | null };
  versionB: { runId: string; agentVersion: string; completedAt: string | null };
  summary: {
    improved: number;
    regressed: number;
    unchanged: number;
    avgScoreA: number;
    avgScoreB: number;
    avgDelta: number;
  };
  cases: ConversationCaseDiff[];
};

export const listConversationDatasets = (projectId?: string) =>
  evalFetch<{ datasets: ConversationDataset[] }>(
    `/conversations/datasets${
      projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''
    }`,
  );

export const getConversationDatasetWithExamples = (id: string) =>
  evalFetch<{ dataset: ConversationDataset; examples: ConversationExample[] }>(
    `/conversations/datasets/${id}`,
  );

export const listConversationRunsForDataset = (datasetId: string) =>
  evalFetch<{ runs: ConversationEvalRun[] }>(
    `/conversations/runs?datasetId=${encodeURIComponent(datasetId)}`,
  );

export const listConversationRunSummariesForDataset = (
  datasetId: string,
  limit = 6,
) =>
  evalFetch<{ summaries: ConversationEvalRunSummary[] }>(
    `/conversations/runs/summaries?datasetId=${encodeURIComponent(datasetId)}&limit=${encodeURIComponent(String(limit))}`,
  );

export const listConversationRunSummaries = (
  limit = 12,
  datasetId?: string,
  projectId?: string,
) =>
  evalFetch<{ summaries: ConversationEvalRunSummary[] }>(
    `/conversations/runs/summaries?limit=${encodeURIComponent(String(limit))}${
      datasetId ? `&datasetId=${encodeURIComponent(datasetId)}` : ''
    }${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ''}`,
  );

export const getConversationRun = (runId: string) =>
  evalFetch<ConversationEvalRun>(`/conversations/runs/${runId}`);

export const getConversationRunResults = (runId: string) =>
  evalFetch<{ results: ConversationEvalResult[] }>(
    `/conversations/runs/${runId}/results`,
  );

export const compareConversationVersions = (
  datasetName: string,
  versionA: string,
  versionB: string,
) =>
  evalFetch<ConversationVersionComparisonResult>(
    `/conversations/runs/compare?datasetName=${encodeURIComponent(datasetName)}&versionA=${encodeURIComponent(versionA)}&versionB=${encodeURIComponent(versionB)}`,
  );

// ─── Prompt Studio API ────────────────────────────────────────────────────────

const PROMPT_STUDIO_BASE = '/prompt-studio';

async function promptFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${PROMPT_STUDIO_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error ?? `Server ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export type PromptVariable = {
  name: string;
  type: string;
  required: boolean;
  description?: string;
};

export type PromptVersionSummary = {
  id: string;
  version: number;
  hash: string;
  label?: string;
  committedAt: string;
};

export type PromptSummary = {
  id: string;
  alias: string;
  description: string;
  variables: PromptVariable[];
  createdAt: string;
  updatedAt: string;
  latestVersion?: PromptVersionSummary;
};

export type PromptVersion = {
  id: string;
  promptId: string;
  version: number;
  template: string;
  hash: string;
  label?: string;
  author?: string;
  committedAt: string;
};

export const listPrompts = () =>
  promptFetch<{ prompts: PromptSummary[] }>('/prompts');

export const listPromptVersions = (promptId: string) =>
  promptFetch<{ versions: PromptVersion[] }>(`/prompts/${encodeURIComponent(promptId)}/versions`);

export const getPromptVersion = (promptId: string, version: number) =>
  promptFetch<PromptVersion>(`/prompts/${encodeURIComponent(promptId)}/versions/${version}`);

export const pullPromptVersion = (promptId: string, opts?: { version?: number; label?: string; hash?: string }) => {
  const params = new URLSearchParams();
  if (opts?.version !== undefined) params.set('version', String(opts.version));
  if (opts?.label) params.set('label', opts.label);
  if (opts?.hash) params.set('hash', opts.hash);
  const qs = params.size > 0 ? `?${params.toString()}` : '';
  return promptFetch<PromptVersion>(`/prompts/${encodeURIComponent(promptId)}/pull${qs}`);
};

export const pushPromptVersion = (promptId: string, input: {
  alias: string;
  description?: string;
  variables?: PromptVariable[];
  template: string;
  label?: string;
}) =>
  promptFetch<{ promptId: string; version: number; hash: string; isNew: boolean; label?: string }>(
    `/prompts/${encodeURIComponent(promptId)}/push`,
    { method: 'POST', body: JSON.stringify(input) },
  );

export const renderPrompt = (promptId: string, input: {
  vars: Record<string, unknown>;
  version?: number;
  label?: string;
}) =>
  promptFetch<{ rendered: string; version: number; hash: string }>(
    `/prompts/${encodeURIComponent(promptId)}/render`,
    { method: 'POST', body: JSON.stringify(input) },
  );

export const runPrompt = (promptId: string, input: {
  vars: Record<string, unknown>;
  version?: number;
  label?: string;
  model?: string;
}) =>
  promptFetch<{
    rendered: string;
    response: string;
    promptTokens?: number;
    completionTokens?: number;
    latencyMs: number;
    version: number;
    hash: string;
  }>(
    `/prompts/${encodeURIComponent(promptId)}/run`,
    { method: 'POST', body: JSON.stringify(input) },
  );

export const labelPromptVersion = (promptId: string, version: number, label: string) =>
  promptFetch<{ ok: boolean; promptId: string; version: number; label: string }>(
    `/prompts/${encodeURIComponent(promptId)}/label`,
    { method: 'POST', body: JSON.stringify({ version, label }) },
  );
