import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// ─── JSON File Store ──────────────────────────────────────────────────────────
// Flat-file persistence layer. Each collection is stored as a JSON array in
// its own file under DATA_DIR (default: ./data). Suitable for local development;
// use a database for multi-process or production writes.

export function getDataDir(): string {
  return (
    runtimeProcess().env?.["DATA_DIR"] ??
    fileURLToPath(new URL("../../../data", import.meta.url))
  );
}

function runtimeProcess(): {
  env?: Record<string, string | undefined>;
  cwd: () => string;
  pid: number;
} {
  const runtime = globalThis as typeof globalThis & {
    process?: {
      env?: Record<string, string | undefined>;
      cwd: () => string;
      pid: number;
    };
  };
  return (
    runtime.process ?? {
      cwd: () => ".",
      pid: 0,
    }
  );
}

const COLLECTION_PATHS: Record<string, string> = {
  "traces.json": "traces/traces.json",
  "interactions.json": "traces/interactions.json",
  "interaction-evals.json": "traces/interaction-evals.json",
  "datasets.json": "single-turn/datasets.json",
  "examples.json": "single-turn/examples.json",
  "evaluation-runs.json": "single-turn/evaluation-runs.json",
  "evaluation-results.json": "single-turn/evaluation-results.json",
  "conversation-datasets.json": "multi-turn/datasets.json",
  "conversation-examples.json": "multi-turn/examples.json",
  "conversation-eval-runs.json": "multi-turn/evaluation-runs.json",
  "conversation-eval-results.json": "multi-turn/evaluation-results.json",
  "benchmark.json": "benchmark/benchmark.json",
  "benchmark-meta.json": "benchmark/benchmark-meta.json",
  "annotations.json": "annotations/annotations.json",
  "annotation-config.json": "annotations/config.json",
  "prompts.json": "prompts/prompts.json",
  "prompt-versions.json": "prompts/prompt-versions.json",
  "eval-run-prompts.json": "prompts/eval-run-prompts.json",
  "repository-experiment-runs.json": "experiments/repository-experiment-runs.json",
  "eval-connectors.json": "pipelines/connectors.json",
  "eval-pipelines.json": "pipelines/pipelines.json",
  "eval-pipeline-runs.json": "pipelines/runs.json",
  "llm-judge-integrations.json": "llm-judge/integrations.json",
  "llm-metric-evaluation-runs.json": "llm-judge/runs.json",
  "observability-metric-results.json": "observability/metric-results.json",
  "alert-rules.json": "alerts/rules.json",
  "dashboard-records.json": "dashboards/dashboard-records.json",
};

const COLLECTIONS_WITHOUT_BACKUPS = new Set([
  "evaluation-results.json",
  "conversation-eval-results.json",
]);

export function getDataFilePath(filename: string): string {
  return join(getDataDir(), COLLECTION_PATHS[filename] ?? filename);
}

function getLegacyDataFilePath(filename: string): string {
  return join(getDataDir(), filename);
}

async function ensureDir(dir: string): Promise<void> {
  if (!existsSync(dir)) {
    await mkdir(dir, { recursive: true });
  }
}

const collectionLocks = new Map<string, Promise<void>>();

async function withCollectionLock<T>(
  filename: string,
  operation: () => Promise<T>,
): Promise<T> {
  const filePath = getDataFilePath(filename);
  const previous = collectionLocks.get(filePath) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const next = previous.catch(() => void 0).then(() => current);
  collectionLocks.set(filePath, next);

  await previous.catch(() => void 0);
  try {
    return await operation();
  } finally {
    release();
    if (collectionLocks.get(filePath) === next) {
      collectionLocks.delete(filePath);
    }
  }
}

function parseCollection<T>(filename: string, raw: string): T[] {
  try {
    const parsed = JSON.parse(raw) as T[];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not parse JSON collection "${filename}": ${message}`);
  }
}

export async function readCollection<T>(filename: string): Promise<T[]> {
  const filePath = getDataFilePath(filename);
  await ensureDir(dirname(filePath));
  const legacyPath = getLegacyDataFilePath(filename);
  if (!existsSync(filePath) && existsSync(legacyPath)) {
    const raw = await readFile(legacyPath, "utf8");
    return parseCollection<T>(filename, raw);
  }
  if (!existsSync(filePath)) return [];
  const raw = await readFile(filePath, "utf8");
  return parseCollection<T>(filename, raw);
}

export async function writeCollection<T>(filename: string, items: T[]): Promise<void> {
  await withCollectionLock(filename, async () => {
    await writeCollectionUnlocked(getDataFilePath(filename), items, {
      backup: !COLLECTIONS_WITHOUT_BACKUPS.has(filename),
    });
  });
}

export async function updateCollection<T>(
  filename: string,
  update: (items: T[]) => T[] | Promise<T[]>,
): Promise<T[]> {
  return withCollectionLock(filename, async () => {
    const current = await readCollection<T>(filename);
    const next = await update(current);
    await writeCollectionUnlocked(getDataFilePath(filename), next, {
      backup: !COLLECTIONS_WITHOUT_BACKUPS.has(filename),
    });
    return next;
  });
}

async function writeCollectionUnlocked<T>(
  filePath: string,
  items: T[],
  options: { backup: boolean },
): Promise<void> {
  const dir = dirname(filePath);
  await ensureDir(dir);

  const suffix = `${Date.now()}-${runtimeProcess().pid}-${Math.random()
    .toString(36)
    .slice(2)}`;
  const tmpPath = join(dir, `.${basename(filePath)}.${suffix}.tmp`);
  const backupPath = join(dir, `${basename(filePath)}.bak.${suffix}`);

  await writeFile(tmpPath, JSON.stringify(items, null, 2), "utf8");

  if (options.backup && existsSync(filePath)) {
    await copyFile(filePath, backupPath);
  }

  await rename(tmpPath, filePath);
}
