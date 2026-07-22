import type { BenchmarkCaseMetric } from "@/types/evaluation-run-series";

export type { CaseMetric } from "@/types/evaluation-run-series";
export type ExecutionRowSample = NonNullable<
  NonNullable<BenchmarkCaseMetric["details"]>["execution"]
>;
