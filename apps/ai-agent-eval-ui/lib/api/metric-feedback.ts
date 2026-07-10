import { withAuthHeaders } from "@/lib/api/auth-headers";

const DEFAULT_API_BASE_URL = "http://localhost:4097";

export type MetricFeedbackVerdict = "agree" | "disagree";

export type MetricFeedbackSourceType =
  | "eval_run"
  | "monitor"
  | "trace_eval"
  | "observability";

export type MetricFeedbackEntityLevel = "case" | "span" | "trace" | "session";

export type MetricFeedback = {
  id: string;
  projectId: string;
  metricName: string;
  metricVersionId?: string | null;
  sourceType: MetricFeedbackSourceType;
  sourceId: string;
  entityLevel: MetricFeedbackEntityLevel;
  entityId: string;
  traceId?: string | null;
  spanId?: string;
  automatedScore?: number | null;
  automatedLabel?: string | null;
  automatedReason?: string | null;
  verdict: MetricFeedbackVerdict;
  qualitativeFeedback?: string | null;
  suggestedScore?: number | null;
  reviewerId: string;
  createdAt: string;
};

export type MetricFeedbackSummary = {
  metricName: string;
  total: number;
  agree: number;
  disagree: number;
  readyForRetune: boolean;
};

export type SubmitMetricFeedbackInput = {
  projectId: string;
  metricName: string;
  metricVersionId?: string | null;
  sourceType: MetricFeedbackSourceType;
  sourceId: string;
  entityLevel: MetricFeedbackEntityLevel;
  entityId: string;
  traceId?: string | null;
  spanId?: string;
  automatedScore?: number | null;
  automatedLabel?: string | null;
  automatedReason?: string | null;
  verdict: MetricFeedbackVerdict;
  qualitativeFeedback?: string | null;
  suggestedScore?: number | null;
};

function getApiBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_EVALS_API_BASE_URL?.trim();
  return (configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL).replace(
    /\/+$/,
    "",
  );
}

function buildApiUrl(path: string, query?: Record<string, string | undefined>) {
  const url = new URL(path, `${getApiBaseUrl()}/`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value) url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

async function fetchMetricFeedbackJson<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(buildApiUrl(path), {
    cache: "no-store",
    ...init,
    headers: withAuthHeaders({
      "content-type": "application/json",
      "x-user-id": "local-user",
      "x-user-role": "annotator",
      ...(init?.headers ?? {}),
    }),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Metric feedback API failed (${response.status}): ${message}`);
  }

  return (await response.json()) as T;
}

export async function submitMetricFeedback(
  input: SubmitMetricFeedbackInput,
): Promise<MetricFeedback> {
  const payload = await fetchMetricFeedbackJson<{ feedback: MetricFeedback }>(
    "/metrics/feedback",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return payload.feedback;
}

export async function fetchMetricFeedbackSummary(params: {
  projectId: string;
  metricName: string;
}): Promise<MetricFeedbackSummary> {
  const payload = await fetchMetricFeedbackJson<{ summary: MetricFeedbackSummary }>(
    buildApiUrl("/metrics/feedback/summary", {
      projectId: params.projectId,
      metricName: params.metricName,
    }),
  );
  return payload.summary;
}

export async function fetchMetricFeedback(params: {
  projectId: string;
  metricName?: string;
  verdict?: MetricFeedbackVerdict;
  limit?: number;
}): Promise<MetricFeedback[]> {
  const payload = await fetchMetricFeedbackJson<{ feedback: MetricFeedback[] }>(
    buildApiUrl("/metrics/feedback", {
      projectId: params.projectId,
      metricName: params.metricName,
      verdict: params.verdict,
      limit: params.limit ? String(params.limit) : undefined,
    }),
  );
  return payload.feedback;
}
