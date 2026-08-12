import {
  getApiBaseUrl,
  withAuthHeaders,
  withForwardedSessionHeaders,
} from "@/lib/api/auth-headers";
import type {
  PromptOptimizationReport,
  PromptOptimizationReportSummary,
  PromptOptimizationsWorkspaceData,
} from "@/types/prompt-optimizations";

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

export async function runPromptOptimization(input: {
  projectId: string;
  datasetId: string;
  promptTemplate: string;
  algorithm: "GEPA" | "MIPROv2";
  label?: string;
  iterations?: number;
  maxExamples?: number;
  integrationId?: string;
  saveToPromptStudio?: boolean;
  promptId?: string;
}): Promise<{
  report: PromptOptimizationReport;
  promptStudio: { promptId: string; version: number } | null;
}> {
  return fetchEvaluationJson("/prompt-optimizations/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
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
