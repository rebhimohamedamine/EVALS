import type { ClickHouseClient } from "./client";
import { resolveCanonicalProjectId } from "../persistence/project-id-aliases";

export type ClickHouseProjectStat = {
  projectId: string;
  traceCount: number;
  lastActive: string | null;
};

export async function listProjectStatsFromClickHouse(params: {
  client: ClickHouseClient;
  apiKey: string;
}): Promise<ClickHouseProjectStat[]> {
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
        WHERE trace_summaries.ApiKey = {p_api_key:String}
        GROUP BY ProjectId, TraceId
      )
      GROUP BY ProjectId
      ORDER BY LastActive DESC
    `,
    queryParams: {
      p_api_key: params.apiKey,
    },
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
    });
}
