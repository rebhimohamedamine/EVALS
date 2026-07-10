import type postgres from "postgres";
import type { RepositoryExperimentRun } from "../../domain/repository-experiments";

export function toJsonValue(value: unknown): postgres.JSONValue {
  return JSON.parse(JSON.stringify(value ?? null)) as postgres.JSONValue;
}

export function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function sqlNull<T>(value: T | null | undefined): T | null {
  return value ?? null;
}

export function resolveRepositoryExperimentDatasetId(run: RepositoryExperimentRun): string {
  return run.datasetId ?? run.dataset?.name ?? run.datasetName;
}

export function resolveRepositoryExperimentExecution(
  run: RepositoryExperimentRun,
): RepositoryExperimentRun["execution"] {
  return run.execution ?? { repetitions: 1, caseConcurrency: 1 };
}
