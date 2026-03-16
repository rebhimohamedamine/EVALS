import type { TraceDetail, TraceListResponse } from './types';

const API_BASE = import.meta.env.VITE_TRACING_API_BASE ?? '/dashboard/api';
const EVAL_BASE = '/evaluation';

export async function fetchTraces(lookback: string, limit: number) {
  const res = await fetch(`${API_BASE}/traces?lookback=${lookback}&limit=${limit}`);
  if (!res.ok) {
    throw new Error(`Server ${res.status}`);
  }
  return (await res.json()) as TraceListResponse;
}

export async function fetchTrace(traceId: string) {
  const res = await fetch(`${API_BASE}/traces/${traceId}`);
  if (!res.ok) {
    throw new Error(`Server ${res.status}`);
  }
  return (await res.json()) as TraceDetail;
}

// ─── Evaluation API ──────────────────────────────────────────────────────────

export type EvaluationMetricsConfig = {
  sql:     string[];
  chart:   string[];
  tool:    string[];
  overall: string[];
};

export type EvalDataset = { id: string; name: string; description: string; createdAt: string; updatedAt: string };
export type EvalRun = { id: string; datasetId: string; agentVersion: string; agentUrl: string; metrics: EvaluationMetricsConfig; status: string; errorMessage?: string; createdAt: string; startedAt?: string; completedAt?: string };
export type EvalMetricResult = { metric: string; category: string; score: number; passed: boolean; detail?: string };
export type EvalResult = { id: string; runId: string; exampleId: string; agentOutput: string; metrics: EvalMetricResult[]; createdAt: string };

async function evalFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${EVAL_BASE}${path}`, { headers: { 'Content-Type': 'application/json' }, ...init });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error ?? `Server ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const createDataset = (name: string, description: string) =>
  evalFetch<EvalDataset>('/datasets', { method: 'POST', body: JSON.stringify({ name, description }) });

export const uploadExamples = (datasetId: string, examples: Array<{ input: string; goldenOutput: string; context?: string }>) =>
  evalFetch<{ count: number }>(`/datasets/${datasetId}/examples`, { method: 'POST', body: JSON.stringify({ examples }) });

export const startEvalRun = (datasetId: string, agentUrl: string, agentVersion: string, metrics: Partial<EvaluationMetricsConfig>) =>
  evalFetch<EvalRun>('/runs', { method: 'POST', body: JSON.stringify({ datasetId, agentUrl, agentVersion, metrics }) });

export const executeEvalRun = (runId: string) =>
  evalFetch<EvalRun>(`/runs/${runId}/execute`, { method: 'POST' });

export const getEvalRun = (runId: string) =>
  evalFetch<EvalRun>(`/runs/${runId}`);

export const getEvalResults = (runId: string) =>
  evalFetch<{ results: EvalResult[] }>(`/runs/${runId}/results`);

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
  goldenSql?: string;
  goldenChart?: string;
  goldenTool?: string;
};

export const evaluateTracesDirectly = (
  items: TraceEvalItem[],
  metrics: Partial<EvaluationMetricsConfig>,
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
