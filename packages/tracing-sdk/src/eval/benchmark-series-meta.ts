import type { BenchmarkRunMeta } from "./types";

const BIRD_MINI_SERIES_IDS = new Set(["bird", "bird-mini"]);

export function buildBenchmarkRunMeta(params: {
  configBenchmark: string;
  datasetName: string;
  sourceMetadata?: Record<string, unknown>;
}): BenchmarkRunMeta {
  const sourceBenchmarkId =
    typeof params.sourceMetadata?.benchmarkId === "string"
      ? params.sourceMetadata.benchmarkId
      : params.configBenchmark;

  if (
    BIRD_MINI_SERIES_IDS.has(params.configBenchmark) ||
    BIRD_MINI_SERIES_IDS.has(sourceBenchmarkId)
  ) {
    return { benchmarkId: "bird" };
  }

  return {
    benchmarkId: params.configBenchmark,
    title: params.datasetName,
  };
}
