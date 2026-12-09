import { join } from "node:path";
import type {
  RepositoryExperimentCaseComparison,
  RepositoryExperimentComparison,
  RepositoryExperimentGuardrailResult,
  RepositoryExperimentResult,
  RepositoryExperimentRun,
  RepositoryExperimentRunManifest,
  RepositoryExperimentRunVariant,
} from "../../domain/repository-experiments";
import { getDataDir } from "./benchmark-data-dir";
import { getPostgresRepositoryExperimentRunStore } from "./postgres-repository-experiment-run.store";

function experimentsDir(): string {
  return join(getDataDir(), "experiments");
}

function runsDir(): string {
  return join(experimentsDir(), "runs");
}

function runDir(runId: string): string {
  return join(runsDir(), runId);
}

function variantDir(runId: string, variantId: string): string {
  return join(runDir(runId), "variants", variantId);
}

export function getRepositoryExperimentRunDir(runId: string): string {
  return runDir(runId);
}

export function getRepositoryExperimentResultPath(
  runId: string,
  variantId: string,
): string {
  return join(variantDir(runId, variantId), "result.json");
}

export function getRepositoryExperimentRepetitionResultPath(
  runId: string,
  variantId: string,
  repetition: number,
): string {
  return join(
    variantDir(runId, variantId),
    "repetitions",
    String(repetition),
    "result.json",
  );
}

export function getRepositoryExperimentRawDir(
  runId: string,
  variantId: string,
  repetition: number,
): string {
  return join(
    variantDir(runId, variantId),
    "repetitions",
    String(repetition),
    "raw",
  );
}

export function getRepositoryExperimentDatasetSnapshotPath(runId: string): string {
  return join(runDir(runId), "dataset.snapshot.json");
}

function postgresStore() {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (!postgres) {
    throw new Error(
      "Repository experiment run store used before configureRepositoryExperimentRunStore() was called.",
    );
  }
  return postgres;
}

export async function saveRepositoryExperimentRun(
  run: RepositoryExperimentRun,
): Promise<void> {
  await postgresStore().saveRun(run);
}

export async function saveRepositoryExperimentVariant(
  runId: string,
  variant: RepositoryExperimentRunVariant,
): Promise<void> {
  await postgresStore().saveVariant(runId, variant);
}

export async function saveRepositoryExperimentVariantResult(
  runId: string,
  variantId: string,
  result: RepositoryExperimentResult,
): Promise<void> {
  await postgresStore().saveVariantResult(runId, variantId, result);
}

export async function saveRepositoryExperimentRepetitionResult(
  runId: string,
  variantId: string,
  repetition: number,
  result: RepositoryExperimentResult,
): Promise<void> {
  await postgresStore().saveRepetitionResult(runId, variantId, repetition, result);
}

export async function saveRepositoryExperimentManifest(
  runId: string,
  manifest: RepositoryExperimentRunManifest,
): Promise<void> {
  await postgresStore().saveManifest(runId, manifest);
}

export async function saveRepositoryExperimentDatasetSnapshot(
  runId: string,
  snapshot: unknown,
): Promise<string> {
  return postgresStore().saveDatasetSnapshot(runId, snapshot);
}

export async function saveRepositoryExperimentComparison(
  runId: string,
  comparison: RepositoryExperimentComparison,
): Promise<void> {
  await postgresStore().saveComparison(runId, comparison);
}

export async function saveRepositoryExperimentCaseComparisons(
  runId: string,
  comparisons: RepositoryExperimentCaseComparison[],
): Promise<void> {
  await postgresStore().saveCaseComparisons(runId, comparisons);
}

export async function saveRepositoryExperimentGuardrails(
  runId: string,
  guardrails: RepositoryExperimentGuardrailResult[],
): Promise<void> {
  await postgresStore().saveGuardrails(runId, guardrails);
}

export async function appendRepositoryExperimentLog(
  runId: string,
  variantId: string,
  entry: { time?: string; stream: "stdout" | "stderr" | "system"; message: string },
): Promise<void> {
  await postgresStore().appendLog(runId, variantId, entry);
}

export async function listRepositoryExperimentRuns(options?: {
  repositoryId?: string;
  limit?: number;
  offset?: number;
  includeLogs?: boolean;
}): Promise<RepositoryExperimentRun[]> {
  return postgresStore().listRuns(options);
}

export async function getRepositoryExperimentRun(
  runId: string,
): Promise<RepositoryExperimentRun | null> {
  return postgresStore().getRun(runId);
}
