import { withAuthHeaders } from "@/lib/api/auth-headers";
import type {
  CreateRedTeamRunInput,
  DashboardRun,
  RedTeamTaxonomy,
} from "@/types/red-team-dashboard";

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

export async function fetchRedTeamRuns(
  projectId: string,
): Promise<{ runs: DashboardRun[] }> {
  const url = new URL(buildUrl("/evaluation/red-team/runs"));
  url.searchParams.set("projectId", projectId);
  const res = await fetch(url.toString(), {
    cache: "no-store",
    headers: withAuthHeaders(),
  });
  if (!res.ok) {
    throw new Error(`Failed to load red team runs (${res.status})`);
  }
  return res.json() as Promise<{ runs: DashboardRun[] }>;
}

export async function fetchRedTeamTaxonomy(): Promise<RedTeamTaxonomy> {
  const res = await fetch(buildUrl("/evaluation/red-team/taxonomy"), {
    cache: "no-store",
    headers: withAuthHeaders(),
  });
  if (!res.ok) {
    throw new Error(`Failed to load red team taxonomy (${res.status})`);
  }
  return res.json() as Promise<RedTeamTaxonomy>;
}

export async function createRedTeamRun(input: CreateRedTeamRunInput): Promise<DashboardRun> {
  const res = await fetch(buildUrl("/evaluation/red-team/runs"), {
    method: "POST",
    headers: withAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message =
      (body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : null) ?? `Failed to create red team run (${res.status})`;
    throw new Error(message);
  }
  return res.json() as Promise<DashboardRun>;
}
