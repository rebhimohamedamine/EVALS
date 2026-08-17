import {
  getApiBaseUrl,
  withAuthHeaders,
  withForwardedSessionHeaders,
} from "@/lib/api/auth-headers";
import type {
  DashboardRecord,
  DashboardWidget,
} from "@/types/dashboard-record";

async function fetchDashboardRecordJson<T>(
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
      `Dashboards request failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as T;
}

export async function listDashboardRecords(
  projectId?: string,
  extraHeaders?: HeadersInit,
): Promise<DashboardRecord[]> {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  const { dashboards } = await fetchDashboardRecordJson<{
    dashboards: DashboardRecord[];
  }>(`/dashboards${query}`, undefined, extraHeaders);
  return dashboards;
}

export async function getDashboardRecord(
  dashboardId: string,
  extraHeaders?: HeadersInit,
): Promise<DashboardRecord> {
  const { dashboard } = await fetchDashboardRecordJson<{
    dashboard: DashboardRecord;
  }>(`/dashboards/${encodeURIComponent(dashboardId)}`, undefined, extraHeaders);
  return dashboard;
}

export async function createDashboardRecord(input: {
  projectId: string;
  name: string;
}): Promise<DashboardRecord> {
  const { dashboard } = await fetchDashboardRecordJson<{
    dashboard: DashboardRecord;
  }>("/dashboards", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return dashboard;
}

export async function updateDashboardRecord(
  dashboardId: string,
  input: {
    name?: string;
    widgets?: DashboardWidget[];
  },
): Promise<DashboardRecord> {
  const { dashboard } = await fetchDashboardRecordJson<{
    dashboard: DashboardRecord;
  }>(`/dashboards/${encodeURIComponent(dashboardId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return dashboard;
}
