import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  RepositoryExperimentCaseComparison,
  RepositoryExperimentComparison,
  RepositoryExperimentGuardrailResult,
  RepositoryExperimentResult,
  RepositoryExperimentRun,
  RepositoryExperimentRunManifest,
  RepositoryExperimentRunVariant,
} from "../../domain/repository-experiments";
import { getDataDir, readCollection } from "./json-file-store";
import { getPostgresRepositoryExperimentRunStore } from "./postgres-repository-experiment-run.store";

const LEGACY_RUNS_FILE = "repository-experiment-runs.json";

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

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2), "utf8");
}

async function readJson<T>(path: string): Promise<T | null> {
  if (!existsSync(path)) return null;
  return JSON.parse(await readFile(path, "utf8")) as T;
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

export async function saveRepositoryExperimentRun(
  run: RepositoryExperimentRun,
): Promise<void> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    await postgres.saveRun(run);
    return;
  }

  await writeJson(join(runDir(run.id), "run.json"), run);

  for (const variant of run.variants) {
    await saveRepositoryExperimentVariant(run.id, variant);
  }
  if (run.comparison) {
    await saveRepositoryExperimentComparison(run.id, run.comparison);
  }
  if (run.caseComparisons) {
    await saveRepositoryExperimentCaseComparisons(run.id, run.caseComparisons);
  }
  if (run.guardrailResults) {
    await saveRepositoryExperimentGuardrails(run.id, run.guardrailResults);
  }
  if (run.manifest) {
    await saveRepositoryExperimentManifest(run.id, run.manifest);
  }
}

export async function saveRepositoryExperimentVariant(
  runId: string,
  variant: RepositoryExperimentRunVariant,
): Promise<void> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    await postgres.saveVariant(runId, variant);
    return;
  }

  await writeJson(join(variantDir(runId, variant.variantId), "variant.json"), variant);
  if (variant.result) {
    await saveRepositoryExperimentVariantResult(runId, variant.variantId, variant.result);
  }
}

export async function saveRepositoryExperimentVariantResult(
  runId: string,
  variantId: string,
  result: RepositoryExperimentResult,
): Promise<void> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    await postgres.saveVariantResult(runId, variantId, result);
    return;
  }

  await writeJson(getRepositoryExperimentResultPath(runId, variantId), result);
}

export async function saveRepositoryExperimentRepetitionResult(
  runId: string,
  variantId: string,
  repetition: number,
  result: RepositoryExperimentResult,
): Promise<void> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    await postgres.saveRepetitionResult(runId, variantId, repetition, result);
    return;
  }

  await writeJson(
    getRepositoryExperimentRepetitionResultPath(runId, variantId, repetition),
    result,
  );
}

export async function saveRepositoryExperimentManifest(
  runId: string,
  manifest: RepositoryExperimentRunManifest,
): Promise<void> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    await postgres.saveManifest(runId, manifest);
    return;
  }

  await writeJson(join(runDir(runId), "manifest.json"), manifest);
}

export async function saveRepositoryExperimentDatasetSnapshot(
  runId: string,
  snapshot: unknown,
): Promise<string> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    return postgres.saveDatasetSnapshot(runId, snapshot);
  }

  const path = getRepositoryExperimentDatasetSnapshotPath(runId);
  await writeJson(path, snapshot);
  return path;
}

export async function saveRepositoryExperimentComparison(
  runId: string,
  comparison: RepositoryExperimentComparison,
): Promise<void> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    await postgres.saveComparison(runId, comparison);
    return;
  }

  await writeJson(join(runDir(runId), "comparison.json"), comparison);
}

export async function saveRepositoryExperimentCaseComparisons(
  runId: string,
  comparisons: RepositoryExperimentCaseComparison[],
): Promise<void> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    await postgres.saveCaseComparisons(runId, comparisons);
    return;
  }

  await writeJson(join(runDir(runId), "case-comparisons.json"), comparisons);
}

export async function saveRepositoryExperimentGuardrails(
  runId: string,
  guardrails: RepositoryExperimentGuardrailResult[],
): Promise<void> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    await postgres.saveGuardrails(runId, guardrails);
    return;
  }

  await writeJson(join(runDir(runId), "guardrails.json"), guardrails);
}

export async function appendRepositoryExperimentLog(
  runId: string,
  variantId: string,
  entry: { time?: string; stream: "stdout" | "stderr" | "system"; message: string },
): Promise<void> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    await postgres.appendLog(runId, variantId, entry);
    return;
  }

  const path = join(variantDir(runId, variantId), "logs.ndjson");
  await mkdir(dirname(path), { recursive: true });
  await appendFile(
    path,
    `${JSON.stringify({ ...entry, time: entry.time ?? new Date().toISOString() })}\n`,
    "utf8",
  );
}

export async function listRepositoryExperimentRuns(): Promise<
  RepositoryExperimentRun[]
> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    return postgres.listRuns();
  }

  const byId = new Map<string, RepositoryExperimentRun>();

  for (const run of await readLegacyRuns()) {
    byId.set(run.id, run);
  }

  if (existsSync(runsDir())) {
    const entries = await readdir(runsDir(), { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const run = await readRunFromFolder(entry.name);
      if (run) byId.set(run.id, run);
    }
  }

  return [...byId.values()].sort((left, right) =>
    left.createdAt > right.createdAt ? -1 : 1,
  );
}

export async function getRepositoryExperimentRun(
  runId: string,
): Promise<RepositoryExperimentRun | null> {
  const postgres = getPostgresRepositoryExperimentRunStore();
  if (postgres) {
    return postgres.getRun(runId);
  }

  return (
    (await readRunFromFolder(runId)) ??
    (await readLegacyRuns()).find((run) => run.id === runId) ??
    null
  );
}

async function readLegacyRuns(): Promise<RepositoryExperimentRun[]> {
  try {
    return await readCollection<RepositoryExperimentRun>(LEGACY_RUNS_FILE);
  } catch {
    return [];
  }
}

async function readRunFromFolder(runId: string): Promise<RepositoryExperimentRun | null> {
  const run = await readJson<RepositoryExperimentRun>(join(runDir(runId), "run.json"));
  if (!run) return null;

  const variants = await Promise.all(
    run.variants.map(async (variant) => {
      const persisted =
        (await readJson<RepositoryExperimentRunVariant>(
          join(variantDir(run.id, variant.variantId), "variant.json"),
        )) ?? variant;
      const result =
        (await readJson<RepositoryExperimentResult>(
          getRepositoryExperimentResultPath(run.id, variant.variantId),
        )) ?? persisted.result ?? null;
      return {
        ...persisted,
        result,
        resultPath: persisted.resultPath ?? getRepositoryExperimentResultPath(run.id, variant.variantId),
      };
    }),
  );

  return {
    ...run,
    variants,
    comparison:
      (await readJson<RepositoryExperimentComparison>(join(runDir(run.id), "comparison.json"))) ??
      run.comparison,
    caseComparisons:
      (await readJson<RepositoryExperimentCaseComparison[]>(
        join(runDir(run.id), "case-comparisons.json"),
      )) ?? run.caseComparisons,
    guardrailResults:
      (await readJson<RepositoryExperimentGuardrailResult[]>(
        join(runDir(run.id), "guardrails.json"),
      )) ?? run.guardrailResults,
    manifest:
      (await readJson<RepositoryExperimentRunManifest>(
        join(runDir(run.id), "manifest.json"),
      )) ?? run.manifest,
    datasetSnapshotPath:
      run.datasetSnapshotPath ??
      (existsSync(getRepositoryExperimentDatasetSnapshotPath(run.id))
        ? getRepositoryExperimentDatasetSnapshotPath(run.id)
        : null),
  };
}
