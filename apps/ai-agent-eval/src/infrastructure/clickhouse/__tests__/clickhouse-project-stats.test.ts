import { describe, expect, it, vi } from "vitest";

import { listProjectStatsFromClickHouse } from "../clickhouse-project-stats";
import type { ClickHouseClient } from "../client";

describe("listProjectStatsFromClickHouse", () => {
  it("applies since, limit, and projectIds to the ClickHouse query", async () => {
    const query = vi.fn().mockResolvedValue([
      {
        ProjectId: "demo",
        TraceCount: 3,
        LastActive: "2026-09-01 12:00:00.000",
      },
    ]);
    const client = { query } as unknown as ClickHouseClient;
    const since = new Date("2026-08-01T00:00:00.000Z");

    const stats = await listProjectStatsFromClickHouse({
      client,
      apiKey: "key-1",
      since,
      limit: 50,
      projectIds: ["demo", "other"],
    });

    expect(stats).toHaveLength(1);
    expect(stats[0]?.projectId).toBe("demo");
    expect(stats[0]?.traceCount).toBe(3);
    expect(query).toHaveBeenCalledTimes(1);
    const arg = query.mock.calls[0]?.[0] as {
      query: string;
      queryParams: Record<string, unknown>;
    };
    expect(arg.query).toContain("StartedAt >= {p_since:DateTime64(3)}");
    expect(arg.query).toContain("LIMIT {p_limit:UInt32}");
    expect(arg.query).toContain("has({p_project_ids:Array(String)}");
    expect(arg.queryParams["p_api_key"]).toBe("key-1");
    expect(arg.queryParams["p_since"]).toEqual(since);
    expect(arg.queryParams["p_limit"]).toBe(50);
    expect(arg.queryParams["p_project_ids"]).toEqual(["demo", "other"]);
  });

  it("scopes by project ids alone for session callers without an api key", async () => {
    const query = vi.fn().mockResolvedValue([
      {
        ProjectId: "demo",
        TraceCount: 4,
        LastActive: "2026-09-01 12:00:00.000",
      },
    ]);
    const client = { query } as unknown as ClickHouseClient;

    const stats = await listProjectStatsFromClickHouse({
      client,
      apiKey: "",
      projectIds: ["demo"],
    });

    expect(stats[0]?.traceCount).toBe(4);
    const arg = query.mock.calls[0]?.[0] as {
      query: string;
      queryParams: Record<string, unknown>;
    };
    expect(arg.query).not.toContain("p_api_key");
    expect(arg.query).toContain("has({p_project_ids:Array(String)}");
    expect(arg.queryParams["p_project_ids"]).toEqual(["demo"]);
  });

  it("returns nothing instead of scanning all tenants without an api key or project ids", async () => {
    const query = vi.fn();
    const client = { query } as unknown as ClickHouseClient;

    const stats = await listProjectStatsFromClickHouse({ client, apiKey: "" });

    expect(stats).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it("omits time and project filters when not provided", async () => {
    const query = vi.fn().mockResolvedValue([]);
    const client = { query } as unknown as ClickHouseClient;

    await listProjectStatsFromClickHouse({
      client,
      apiKey: "key-1",
      limit: 10,
    });

    const arg = query.mock.calls[0]?.[0] as {
      query: string;
      queryParams: Record<string, unknown>;
    };
    expect(arg.query).not.toContain("p_since");
    expect(arg.query).not.toContain("p_project_ids");
    expect(arg.queryParams["p_limit"]).toBe(10);
  });
});
