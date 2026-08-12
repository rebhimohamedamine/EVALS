import {
  getApiBaseUrl,
  withAuthHeaders,
  withForwardedSessionHeaders,
} from "@/lib/api/auth-headers";

export type AdaptiveMetricVersion = {
  id: string;
  metricId: string;
  version: number;
  status: "draft" | "active" | "archived";
  systemPrompt: string;
  criteriaPrompt: string;
  fewShotExamples: Array<{
    input: string;
    output: string;
    score: number;
    reason: string;
    verdict?: "agree" | "disagree";
  }>;
  configuration?: AdaptiveMetricConfiguration;
  parentVersionId?: string | null;
  feedbackCount: number;
  createdBy: string;
  createdAt: string;
  activatedAt?: string | null;
};

export type AdaptiveMetricOutputType = "boolean" | "categorical" | "count";
export type AdaptiveMetricThresholdOperator =
  | "="
  | ">"
  | "<"
  | ">="
  | "<="
  | "!=";

export type AdaptiveMetricThreshold = {
  id: string;
  operator: AdaptiveMetricThresholdOperator;
  value: boolean | string | number;
  color: string;
};

export type AdaptiveMetricJudge = {
  id: string;
  name: string;
  model: string;
  integrationId?: string;
  provider?: string;
};

export type AdaptiveMetricConfiguration = {
  selectedModel?: string;
  integrationId?: string;
  judgeCount: number;
  judges: AdaptiveMetricJudge[];
  outputType: AdaptiveMetricOutputType;
  thresholds: AdaptiveMetricThreshold[];
};

export type RetuneAdaptiveMetricResult = {
  queued: boolean;
  jobId?: string;
  metricId?: string;
  metricName?: string;
  previousVersion?: AdaptiveMetricVersion;
  version?: AdaptiveMetricVersion;
  changelog?: string;
  mode?: "llm" | "heuristic";
};


function buildApiUrl(path: string, query?: Record<string, string | undefined>) {
  const url = new URL(path, `${getApiBaseUrl()}/`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value) url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

export type AdaptiveMetricSummary = {
  id: string;
  projectId: string;
  name: string;
  level: string;
  baseRubricId?: string | null;
  createdAt: string;
  updatedAt: string;
  activeVersion?: AdaptiveMetricVersion | null;
};

export async function listAdaptiveMetrics(
  projectId: string,
  extraHeaders?: HeadersInit,
): Promise<AdaptiveMetricSummary[]> {
  const response = await fetch(
    buildApiUrl("/metrics/adaptive", { projectId }),
    {
      cache: "no-store",
      credentials: "include",
      headers: extraHeaders
        ? withForwardedSessionHeaders(extraHeaders)
        : withAuthHeaders(),
    },
  );
  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Adaptive metric API failed (${response.status}): ${message}`,
    );
  }
  const data = (await response.json()) as { metrics: AdaptiveMetricSummary[] };
  return data.metrics;
}

export type MetricScoreComparison = {
  entityLevel: "case" | "span" | "trace" | "session";
  entityId: string;
  traceId?: string | null;
  previousScore?: number | null;
  previousVersionId?: string | null;
  newScore?: number | null;
  newVersionId?: string | null;
  delta?: number | null;
  detail?: string | null;
  error?: string | null;
};

export type MetricRecalculationRun = {
  id: string;
  projectId: string;
  metricId: string;
  metricName: string;
  versionId: string;
  previousVersionId?: string | null;
  scope: "feedback" | "manual";
  status: "pending" | "running" | "completed" | "failed" | "partial";
  totalEntities: number;
  completedEntities: number;
  failedEntities: number;
  comparisons: MetricScoreComparison[];
  error?: string | null;
  createdBy: string;
  createdAt: string;
  completedAt?: string | null;
};

export type RecalculateAdaptiveMetricResult = {
  queued: boolean;
  jobId?: string;
  run?: MetricRecalculationRun;
};

export async function recalculateAdaptiveMetric(params: {
  projectId: string;
  metricName: string;
  async?: boolean;
}): Promise<RecalculateAdaptiveMetricResult> {
  const response = await fetch(
    buildApiUrl(
      `/metrics/adaptive/by-name/${encodeURIComponent(params.metricName)}/recalculate`,
      {
        projectId: params.projectId,
        async: params.async ? "true" : undefined,
      },
    ),
    {
      method: "POST",
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders({
        "x-user-id": "local-user",
        "x-user-role": "annotator",
      }),
    },
  );

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Adaptive metric API failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as RecalculateAdaptiveMetricResult;
}

export async function fetchMetricRecalculations(params: {
  projectId: string;
  metricName: string;
}): Promise<MetricRecalculationRun[]> {
  const response = await fetch(
    buildApiUrl(
      `/metrics/adaptive/by-name/${encodeURIComponent(params.metricName)}/recalculations`,
      { projectId: params.projectId },
    ),
    {
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders({
        "x-user-id": "local-user",
        "x-user-role": "annotator",
      }),
    },
  );

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Adaptive metric API failed (${response.status}): ${message}`,
    );
  }

  const payload = (await response.json()) as { runs: MetricRecalculationRun[] };
  return payload.runs;
}

export async function activateAdaptiveMetricVersion(params: {
  metricId: string;
  versionId: string;
  projectId: string;
  recalculate?: boolean;
  async?: boolean;
}): Promise<{
  version: AdaptiveMetricVersion;
  recalculation?: RecalculateAdaptiveMetricResult | { error: string };
}> {
  const response = await fetch(
    buildApiUrl(
      `/metrics/adaptive/${params.metricId}/versions/${params.versionId}/activate`,
      {
        projectId: params.projectId,
        recalculate: params.recalculate ? "true" : undefined,
        async: params.async ? "true" : undefined,
      },
    ),
    {
      method: "POST",
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders({
        "x-user-id": "local-user",
        "x-user-role": "admin",
      }),
    },
  );

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Adaptive metric API failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as {
    version: AdaptiveMetricVersion;
    recalculation?: RecalculateAdaptiveMetricResult | { error: string };
  };
}

export async function retuneAdaptiveMetric(params: {
  projectId: string;
  metricName: string;
  async?: boolean;
}): Promise<RetuneAdaptiveMetricResult> {
  const response = await fetch(
    buildApiUrl(
      `/metrics/adaptive/by-name/${encodeURIComponent(params.metricName)}/retune`,
      {
        projectId: params.projectId,
        async: params.async ? "true" : undefined,
      },
    ),
    {
      method: "POST",
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders({
        "x-user-id": "local-user",
        "x-user-role": "annotator",
      }),
    },
  );

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Adaptive metric API failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as RetuneAdaptiveMetricResult;
}

export type AdaptiveMetricExport = {
  exportedAt: string;
  sourceProjectId: string;
  metricName: string;
  level: "span" | "trace" | "session";
  baseRubricId: string;
  versions: Array<{
    version: number;
    status: "draft" | "active" | "archived";
    systemPrompt: string;
    criteriaPrompt: string;
    fewShotExamples: AdaptiveMetricVersion["fewShotExamples"];
    feedbackCount: number;
  }>;
};

export async function exportAdaptiveMetric(params: {
  projectId: string;
  metricName: string;
}): Promise<AdaptiveMetricExport> {
  const response = await fetch(
    buildApiUrl(
      `/metrics/adaptive/by-name/${encodeURIComponent(params.metricName)}/export`,
      { projectId: params.projectId },
    ),
    {
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders({
        "x-user-id": "local-user",
        "x-user-role": "admin",
      }),
    },
  );
  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Adaptive metric API failed (${response.status}): ${message}`,
    );
  }
  const payload = (await response.json()) as { export: AdaptiveMetricExport };
  return payload.export;
}

export async function importAdaptiveMetric(params: {
  projectId: string;
  export: AdaptiveMetricExport;
  activateLatest?: boolean;
}) {
  const response = await fetch(
    buildApiUrl("/metrics/adaptive/import", { projectId: params.projectId }),
    {
      method: "POST",
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders({
        "content-type": "application/json",
        "x-user-id": "local-user",
        "x-user-role": "admin",
      }),
      body: JSON.stringify({
        export: params.export,
        activateLatest: params.activateLatest ?? false,
      }),
    },
  );
  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Adaptive metric API failed (${response.status}): ${message}`,
    );
  }
  return (await response.json()) as {
    metricId: string;
    metricName: string;
    importedVersionCount: number;
  };
}

export async function fetchAdaptiveMetricByName(params: {
  projectId: string;
  metricName: string;
}) {
  const response = await fetch(
    buildApiUrl(
      `/metrics/adaptive/by-name/${encodeURIComponent(params.metricName)}`,
      { projectId: params.projectId },
    ),
    {
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders({
        "x-user-id": "local-user",
        "x-user-role": "annotator",
      }),
    },
  );
  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Adaptive metric API failed (${response.status}): ${message}`,
    );
  }
  return (await response.json()) as {
    metric: {
      id: string;
      name: string;
      activeVersion: AdaptiveMetricVersion | null;
    };
  };
}

export async function fetchAdaptiveMetricVersions(params: {
  metricId: string;
}): Promise<AdaptiveMetricVersion[]> {
  const response = await fetch(
    buildApiUrl(`/metrics/adaptive/${params.metricId}/versions`),
    {
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders({
        "x-user-id": "local-user",
        "x-user-role": "annotator",
      }),
    },
  );
  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Adaptive metric API failed (${response.status}): ${message}`,
    );
  }
  const payload = (await response.json()) as {
    versions: AdaptiveMetricVersion[];
  };
  return payload.versions;
}

export async function createAdaptiveMetricVersion(params: {
  metricId: string;
  systemPrompt: string;
  criteriaPrompt: string;
  fewShotExamples?: AdaptiveMetricVersion["fewShotExamples"];
  configuration?: AdaptiveMetricConfiguration;
  parentVersionId?: string | null;
  feedbackCount?: number;
}) {
  const response = await fetch(
    buildApiUrl(`/metrics/adaptive/${params.metricId}/versions`),
    {
      method: "POST",
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders({
        "content-type": "application/json",
        "x-user-id": "local-user",
        "x-user-role": "admin",
      }),
      body: JSON.stringify({
        systemPrompt: params.systemPrompt,
        criteriaPrompt: params.criteriaPrompt,
        fewShotExamples: params.fewShotExamples ?? [],
        configuration: params.configuration,
        parentVersionId: params.parentVersionId ?? null,
        feedbackCount: params.feedbackCount ?? 0,
      }),
    },
  );
  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Adaptive metric API failed (${response.status}): ${message}`,
    );
  }
  return (await response.json()) as { version: AdaptiveMetricVersion };
}
