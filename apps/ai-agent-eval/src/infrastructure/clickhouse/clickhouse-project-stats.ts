import type { ClickHouseClient } from "./client";
import {
  expandProjectIdsForQuery,
  resolveCanonicalProjectId,
} from "../persistence/project-id-aliases";

export type ClickHouseProjectStat = {
  projectId: string;
  traceCount: number;
  lastActive: string | null;
};

export type ListProjectStatsFromClickHouseParams = {
  client: ClickHouseClient;
  /**
   * Empty for browser-session callers, who have no API key of their own. They
   * must pass `projectIds` instead, which the caller has already authorized.
   */
  apiKey: string;
  /** Inclusive lower bound on StartedAt. Omit / null = no lower bound. */
  since?: Date | null;
  /** Exclusive upper bound on StartedAt. Omit / null = no upper bound. */
  until?: Date | null;
  /** Max projects after aggregation (ORDER BY LastActive DESC). */
  limit?: number;
  /** Restrict to these project ids when known (avoids scanning unrelated tenants). */
  projectIds?: string[] | null;
};

/**
 * Aggregate per-project trace counts from ClickHouse.
 * Always prefers a time window + LIMIT — callers must pass lookback-derived `since`
 * and the same `limit` as the projects list endpoint.
 */
export async function listProjectStatsFromClickHouse(
  params: ListProjectStatsFromClickHouseParams,
): Promise<ClickHouseProjectStat[]> {
  const limit =
    typeof params.limit === "number" && Number.isFinite(params.limit) && params.limit > 0
      ? Math.min(Math.floor(params.limit), 5000)
      : 2000;

  const projectIds =
    params.projectIds && params.projectIds.length > 0
      ? Array.from(
          new Set(
            params.projectIds
              .map((id) => id.trim())
              .filter(Boolean)
              .flatMap((id) => expandProjectIdsForQuery(id)),
          ),
        )
      : null;

  // Without an API key the only tenant boundary is the authorized project list;
  // never fall back to scanning every project.
  if (!params.apiKey && !projectIds) return [];

  const where: string[] = [];
  const queryParams: Record<string, unknown> = { p_limit: limit };
  if (params.apiKey) {
    where.push("trace_summaries.ApiKey = {p_api_key:String}");
    queryParams["p_api_key"] = params.apiKey;
  }

  if (params.since) {
    where.push("trace_summaries.StartedAt >= {p_since:DateTime64(3)}");
    queryParams["p_since"] = params.since;
  }
  if (params.until) {
    where.push("trace_summaries.StartedAt < {p_until:DateTime64(3)}");
    queryParams["p_until"] = params.until;
  }
  if (projectIds) {
    where.push("has({p_project_ids:Array(String)}, trace_summaries.ProjectId)");
    queryParams["p_project_ids"] = projectIds;
  }

  const rows = await params.client.query<{
    ProjectId: string;
    TraceCount: number;
    LastActive: string | null;
  }>({
    query: `
      SELECT
        ProjectId,
        count() AS TraceCount,
        max(StartedAt) AS LastActive
      FROM (
        SELECT
          ProjectId,
          TraceId,
          argMax(StartedAt, UpdatedAt) AS StartedAt
        FROM trace_summaries
        WHERE ${where.join("\n          AND ")}
        GROUP BY ProjectId, TraceId
      )
      GROUP BY ProjectId
      ORDER BY LastActive DESC
      LIMIT {p_limit:UInt32}
    `,
    queryParams,
  });

  const merged = new Map<string, { traceCount: number; lastActiveMs: number | null }>();
  for (const row of rows) {
    const projectId = resolveCanonicalProjectId(row.ProjectId);
    const lastMs = row.LastActive ? Date.parse(row.LastActive.replace(" ", "T") + "Z") : null;
    const existing = merged.get(projectId);
    if (!existing) {
      merged.set(projectId, {
        traceCount: Number(row.TraceCount),
        lastActiveMs: lastMs,
      });
      continue;
    }
    existing.traceCount += Number(row.TraceCount);
    if (lastMs != null && (existing.lastActiveMs == null || lastMs > existing.lastActiveMs)) {
      existing.lastActiveMs = lastMs;
    }
  }

  return Array.from(merged.entries())
    .map(([projectId, data]) => ({
      projectId,
      traceCount: data.traceCount,
      lastActive:
        data.lastActiveMs == null ? null : new Date(data.lastActiveMs).toISOString(),
    }))
    .sort((a, b) => {
      const aMs = a.lastActive ? Date.parse(a.lastActive) : 0;
      const bMs = b.lastActive ? Date.parse(b.lastActive) : 0;
      return bMs - aMs;
    })
    .slice(0, limit);
}
