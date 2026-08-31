import {
  getApiBaseUrl,
  withAuthHeaders,
  withForwardedSessionHeaders,
} from "@/lib/api/auth-headers";
import type {
  GepaConfig,
  Miprov2Config,
  PromptOptimizationLegacyMetric,
  PromptOptimizationMetricsConfig,
  PromptOptimizationReport,
  PromptOptimizationReportSummary,
  PromptOptimizationRunConfig,
  PromptOptimizationStreamEvent,
  PromptOptimizationTarget,
  PromptOptimizationsWorkspaceData,
} from "@/types/prompt-optimizations";

export type RunPromptOptimizationInput = {
  projectId: string;
  datasetId: string;
  promptTemplate?: string;
  messages?: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  algorithm: "GEPA" | "MIPROv2";
  label?: string;
  /** @deprecated Prefer gepa.iterations / miprov2.numTrials. */
  iterations?: number;
  maxExamples?: number;
  /** @deprecated Prefer metrics + metricPacks (Phase 2). */
  metric?: PromptOptimizationLegacyMetric;
  metricParams?: {
    caseSensitive?: boolean;
    jsonSchema?: string;
    taskIntroduction?: string;
    evaluationCriteria?: string;
    referenceKey?: string;
  };
  metrics?: PromptOptimizationMetricsConfig;
  metricPacks?: string[];
  target?: PromptOptimizationTarget;
  gepa?: GepaConfig;
  miprov2?: Miprov2Config;
  runConfig?: PromptOptimizationRunConfig;
  engine?: "legacy" | "sdk";
  integrationId?: string;
  saveToPromptStudio?: boolean;
  promptId?: string;
};

async function fetchEvaluationJson<T>(
  path: string,
  init?: RequestInit,
  // See lib/api/evaluation.ts's fetchEvaluationJson for why this exists.
  extraHeaders?: HeadersInit,
): Promise<T> {
  const response = await fetch(
    new URL(`/evaluation${path}`, `${getApiBaseUrl()}/`),
    {
      cache: "no-store",
      credentials: "include",
      ...init,
      headers: {
        ...(extraHeaders ? withForwardedSessionHeaders(extraHeaders) : withAuthHeaders()),
        ...(init?.headers ?? {}),
      },
    },
  );

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Prompt optimizations request failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as T;
}

export async function fetchPromptOptimizationReports(
  projectId?: string,
  extraHeaders?: HeadersInit,
): Promise<PromptOptimizationReportSummary[]> {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  const { reports } = await fetchEvaluationJson<{
    reports: PromptOptimizationReportSummary[];
  }>(`/prompt-optimizations${query}`, undefined, extraHeaders);
  return reports;
}

export async function fetchPromptOptimizationReport(
  id: string,
  extraHeaders?: HeadersInit,
): Promise<PromptOptimizationReport> {
  const { report } = await fetchEvaluationJson<{
    report: PromptOptimizationReport;
  }>(`/prompt-optimizations/${encodeURIComponent(id)}`, undefined, extraHeaders);
  return report;
}

export async function runPromptOptimization(
  input: RunPromptOptimizationInput,
): Promise<{
  report: PromptOptimizationReport;
  promptStudio: { promptId: string; version: number } | null;
}> {
  return fetchEvaluationJson("/prompt-optimizations/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function runPromptOptimizationStream(
  input: RunPromptOptimizationInput,
  onEvent: (event: PromptOptimizationStreamEvent) => void,
  options?: { signal?: AbortSignal },
): Promise<{
  report: PromptOptimizationReport;
  promptStudio: { promptId: string; version: number } | null;
}> {
  const response = await fetch(
    new URL(`/evaluation/prompt-optimizations/run?stream=1`, `${getApiBaseUrl()}/`),
    {
      method: "POST",
      credentials: "include",
      headers: withAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(input),
      signal: options?.signal,
    },
  );

  if (!response.ok || !response.body) {
    const message = await response.text();
    throw new Error(
      `Prompt optimizations request failed (${response.status}): ${message}`,
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: {
    report: PromptOptimizationReport;
    promptStudio: { promptId: string; version: number } | null;
  } | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const event = JSON.parse(trimmed) as PromptOptimizationStreamEvent;
      onEvent(event);
      if (event.type === "result") {
        finalResult = { report: event.report, promptStudio: event.promptStudio };
      }
      if (event.type === "error") {
        throw new Error(event.error);
      }
    }
  }

  if (buffer.trim()) {
    const event = JSON.parse(buffer.trim()) as PromptOptimizationStreamEvent;
    onEvent(event);
    if (event.type === "result") {
      finalResult = { report: event.report, promptStudio: event.promptStudio };
    }
    if (event.type === "error") {
      throw new Error(event.error);
    }
  }

  if (!finalResult) {
    throw new Error("Optimization stream ended without a result.");
  }
  return finalResult;
}

export async function fetchPromptOptimizationsWorkspace(
  projectId?: string,
  extraHeaders?: HeadersInit,
): Promise<PromptOptimizationsWorkspaceData> {
  try {
    const reports = await fetchPromptOptimizationReports(projectId, extraHeaders);
    const mostRecent = reports[0];
    const selected = mostRecent
      ? await fetchPromptOptimizationReport(mostRecent.id, extraHeaders)
      : null;

    return { reports, selected, error: null };
  } catch (error) {
    return {
      reports: [],
      selected: null,
      error:
        error instanceof Error
          ? error.message
          : "Unable to load prompt optimization reports.",
    };
  }
}
