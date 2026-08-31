import { describe, expect, it } from "vitest";
import {
  benchmarkSeriesFingerprintParts,
  isBirdMiniSeriesBenchmarkId,
} from "../benchmark-series";

describe("benchmarkSeriesFingerprintParts", () => {
  it("groups bird and bird-mini under the same legacy series", () => {
    const legacy = benchmarkSeriesFingerprintParts("proj-1", {
      benchmarkId: "bird",
    });
    const renamed = benchmarkSeriesFingerprintParts("proj-1", {
      benchmarkId: "bird-mini",
      title: "benchmark-bird-mini-mini_dev_sqlite-all",
    });

    expect(legacy).toEqual(renamed);
    expect(isBirdMiniSeriesBenchmarkId("bird")).toBe(true);
    expect(isBirdMiniSeriesBenchmarkId("bird-mini")).toBe(true);
    expect(isBirdMiniSeriesBenchmarkId("bird-dev")).toBe(false);
  });

  it("keeps other benchmarks sensitive to title", () => {
    const spiderA = benchmarkSeriesFingerprintParts("proj-1", {
      benchmarkId: "spider",
      title: "benchmark-spider-dev-all",
    });
    const spiderB = benchmarkSeriesFingerprintParts("proj-1", {
      benchmarkId: "spider",
      title: "benchmark-spider-train-all",
    });

    expect(spiderA).not.toEqual(spiderB);
  });
});
