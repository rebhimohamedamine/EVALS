export type BenchmarkSeriesMeta = {
  benchmarkId: string;
  title?: string;
  variant?: string;
  filters?: Record<string, unknown>;
};

const BIRD_MINI_SERIES_IDS = new Set(["bird", "bird-mini"]);

export function isBirdMiniSeriesBenchmarkId(benchmarkId: string): boolean {
  return BIRD_MINI_SERIES_IDS.has(benchmarkId);
}

/** Fingerprint parts for grouping benchmark test-run versions in the UI. */
export function benchmarkSeriesFingerprintParts(
  projectId: string,
  benchmark: BenchmarkSeriesMeta,
): unknown[] {
  if (isBirdMiniSeriesBenchmarkId(benchmark.benchmarkId)) {
    return [projectId, "benchmark", "bird", undefined, undefined, undefined];
  }

  return [
    projectId,
    "benchmark",
    benchmark.benchmarkId,
    benchmark.title,
    benchmark.variant,
    benchmark.filters,
  ];
}
