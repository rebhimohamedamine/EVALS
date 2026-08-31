import { describe, expect, it, vi } from "vitest";
import {
  ClickHouseTenancyError,
  resolveTraceListQueryParams,
} from "../query-builder";

describe("ClickHouse query builder", () => {
  it("requires projectId for trace list queries", () => {
    expect(() =>
      resolveTraceListQueryParams({
        apiKey: "local-dev",
        filter: { since: new Date("2026-01-01T00:00:00.000Z") },
      }),
    ).toThrow(ClickHouseTenancyError);
  });

  it("builds query params with projectId and default time range", () => {
    const params = resolveTraceListQueryParams({
      apiKey: "local-dev",
      filter: {
        projectId: "demo",
        since: new Date("2026-01-01T00:00:00.000Z"),
        until: new Date("2026-02-01T00:00:00.000Z"),
        limit: 25,
      },
    });

    expect(params.projectId).toBe("demo");
    expect(params.projectIds).toContain("demo");
    expect(params.apiKey).toBe("local-dev");
    expect(params.projectScoped).toBe(false);
    expect(params.limit).toBe(25);
  });

  it("marks projectScoped reads for dashboard trace listing", () => {
    const params = resolveTraceListQueryParams({
      apiKey: "local-dev",
      filter: {
        projectId: "demo",
        projectScoped: true,
        since: new Date("2026-01-01T00:00:00.000Z"),
        until: new Date("2026-02-01T00:00:00.000Z"),
      },
    });

    expect(params.projectScoped).toBe(true);
  });

  it("logs a warning in dev when time range is omitted", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    resolveTraceListQueryParams({
      apiKey: "local-dev",
      filter: { projectId: "demo" },
    });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
