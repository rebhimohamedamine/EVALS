import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/dashboard", () => ({
  fetchDashboardTraces: vi.fn(),
}));

import { fetchDashboardTraces } from "@/lib/api/dashboard";
import { hasAnyTracesForProject } from "@/lib/setup/has-project-traces";

describe("hasAnyTracesForProject", () => {
  beforeEach(() => {
    vi.mocked(fetchDashboardTraces).mockReset();
  });

  it("returns false for an empty project id without calling the API", async () => {
    await expect(hasAnyTracesForProject("  ")).resolves.toBe(false);
    expect(fetchDashboardTraces).not.toHaveBeenCalled();
  });

  it("returns true when at least one trace exists", async () => {
    vi.mocked(fetchDashboardTraces).mockResolvedValueOnce([{ id: "t1" } as never]);
    await expect(hasAnyTracesForProject("demo")).resolves.toBe(true);
    expect(fetchDashboardTraces).toHaveBeenCalledWith(
      { projectId: "demo", limit: 1, lookback: "all", offset: 0 },
      undefined,
    );
  });

  it("returns false when the project has no traces", async () => {
    vi.mocked(fetchDashboardTraces).mockResolvedValueOnce([]);
    await expect(hasAnyTracesForProject("demo")).resolves.toBe(false);
  });
});
