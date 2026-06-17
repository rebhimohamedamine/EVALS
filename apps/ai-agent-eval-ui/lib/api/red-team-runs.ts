import { withAuthHeaders } from "@/lib/api/auth-headers";
import type { DashboardRun } from "@/types/red-team-dashboard";

const DEFAULT_API_BASE_URL = "http://localhost:4097";

function getApiBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_EVALS_API_BASE_URL?.trim();
  const rawBase =
    configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL;
  const trimmed = rawBase.replace(/\/+$/, "");
  return trimmed.endsWith("/dashboard")
    ? trimmed.slice(0, -"/dashboard".length)
    : trimmed;
}

function buildUrl(path: string) {
  return new URL(path, `${getApiBaseUrl()}/`).toString();
}

export async function fetchRedTeamRuns(): Promise<{ runs: DashboardRun[] }> {
  const res = await fetch(buildUrl("/evaluation/red-team/runs"), {
    cache: "no-store",
    headers: withAuthHeaders(),
  });
  if (!res.ok) {
    throw new Error(`Failed to load red team runs (${res.status})`);
  }
  return res.json() as Promise<{ runs: DashboardRun[] }>;
}
