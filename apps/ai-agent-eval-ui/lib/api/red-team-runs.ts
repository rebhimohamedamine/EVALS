import {
  getApiBaseUrl,
  withAuthHeaders,
  withForwardedSessionHeaders,
} from "@/lib/api/auth-headers";
import type {
  CreateRedTeamRunInput,
  DashboardRun,
  RedTeamTaxonomy,
} from "@/types/red-team-dashboard";

function buildUrl(path: string) {
  return new URL(path, `${getApiBaseUrl()}/`).toString();
}

function authHeaders(extraHeaders?: HeadersInit, extras?: HeadersInit) {
  return extraHeaders
    ? withForwardedSessionHeaders({ ...(extras ?? {}), ...extraHeaders })
    : withAuthHeaders(extras);
}

export async function fetchRedTeamRuns(
  projectId: string,
  extraHeaders?: HeadersInit,
): Promise<{ runs: DashboardRun[] }> {
  const url = new URL(buildUrl("/evaluation/red-team/runs"));
  url.searchParams.set("projectId", projectId);
  const res = await fetch(url.toString(), {
    cache: "no-store",
    credentials: "include",
    headers: authHeaders(extraHeaders),
  });
  if (!res.ok) {
    throw new Error(`Failed to load red team runs (${res.status})`);
  }
  return res.json() as Promise<{ runs: DashboardRun[] }>;
}

export async function fetchRedTeamRun(
  runId: string,
  extraHeaders?: HeadersInit,
): Promise<DashboardRun> {
  const res = await fetch(
    buildUrl(`/evaluation/red-team/runs/${encodeURIComponent(runId)}`),
    {
      cache: "no-store",
      credentials: "include",
      headers: authHeaders(extraHeaders),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to load red team run (${res.status})`);
  }
  return res.json() as Promise<DashboardRun>;
}

export async function fetchRedTeamTaxonomy(
  extraHeaders?: HeadersInit,
): Promise<RedTeamTaxonomy> {
  const res = await fetch(buildUrl("/evaluation/red-team/taxonomy"), {
    cache: "no-store",
    credentials: "include",
    headers: authHeaders(extraHeaders),
  });
  if (!res.ok) {
    throw new Error(`Failed to load red team taxonomy (${res.status})`);
  }
  return res.json() as Promise<RedTeamTaxonomy>;
}

export async function createRedTeamRun(
  input: CreateRedTeamRunInput,
): Promise<DashboardRun> {
  const res = await fetch(buildUrl("/evaluation/red-team/runs"), {
    method: "POST",
    credentials: "include",
    headers: withAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message =
      (body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : null) ?? `Failed to create red team run (${res.status})`;
    throw new Error(message);
  }
  return res.json() as Promise<DashboardRun>;
}
