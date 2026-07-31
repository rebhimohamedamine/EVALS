import { withAuthHeaders } from "@/lib/api/auth-headers";

const DEFAULT_API_BASE_URL = "http://localhost:4097";

export type AlertMetricLevel = "span" | "trace" | "session";
export type AlertAggregation =
  | "average"
  | "minimum"
  | "maximum"
  | "sum"
  | "count";
export type AlertOperator = "gt" | "gte" | "lt" | "lte" | "eq";

export type AlertMetricOption = {
  id: string;
  name: string;
  level: AlertMetricLevel;
  unit: string | null;
  kind: string | null;
  source: "project" | "telemetry";
};

export type AlertCondition = {
  id: string;
  metric: string;
  level: AlertMetricLevel;
  aggregation: AlertAggregation;
  operator: AlertOperator;
  threshold: number;
};

export type AlertRule = {
  id: string;
  projectId: string;
  streamId: string;
  name: string;
  severity: "info" | "warning" | "critical";
  windowMinutes: number;
  enabled: boolean;
  conditions: AlertCondition[];
  createdAt: string;
  updatedAt: string;
};

export type SaveAlertRuleInput = Pick<
  AlertRule,
  | "projectId"
  | "streamId"
  | "name"
  | "severity"
  | "windowMinutes"
  | "enabled"
  | "conditions"
>;

function getApiBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_EVALS_API_BASE_URL?.trim();
  const rawBase =
    configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL;
  const trimmed = rawBase.replace(/\/+$/, "");
  return trimmed.endsWith("/dashboard")
    ? trimmed.slice(0, -"/dashboard".length)
    : trimmed;
}

function buildAlertsUrl(
  path: string,
  query?: Record<string, string | undefined>,
) {
  const url = new URL(`/alerts${path}`, `${getApiBaseUrl()}/`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

async function request<T>(
  path: string,
  options?: RequestInit,
  query?: Record<string, string | undefined>,
) {
  const response = await fetch(buildAlertsUrl(path, query), {
    cache: "no-store",
    ...options,
    headers: withAuthHeaders(
      options?.body
        ? { "Content-Type": "application/json", ...options.headers }
        : options?.headers,
    ),
  });
  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Alert API request failed (${response.status}): ${message}`);
  }
  return (await response.json()) as T;
}

export async function fetchAlertMetrics(projectId: string) {
  const response = await request<{ metrics: AlertMetricOption[] }>("/metrics", undefined, {
    projectId,
  });
  return response.metrics;
}

export async function fetchAlertConfiguration(
  projectId: string,
  streamId: string,
) {
  const [metrics, ruleResponse] = await Promise.all([
    fetchAlertMetrics(projectId),
    request<{ rules: AlertRule[] }>("/rules", undefined, {
      projectId,
      streamId,
    }),
  ]);
  return { metrics, rules: ruleResponse.rules };
}

export async function createAlertRule(input: SaveAlertRuleInput) {
  const response = await request<{ rule: AlertRule }>("/rules", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return response.rule;
}

export async function updateAlertRule(
  id: string,
  input: Omit<SaveAlertRuleInput, "projectId" | "streamId">,
) {
  const response = await request<{ rule: AlertRule }>(
    `/rules/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return response.rule;
}

export async function deleteAlertRule(id: string) {
  await request<{ deleted: boolean }>(`/rules/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
