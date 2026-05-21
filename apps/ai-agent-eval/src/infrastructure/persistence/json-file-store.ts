import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

// ─── JSON File Store ──────────────────────────────────────────────────────────
// Flat-file persistence layer. Each collection is stored as a JSON array in
// its own file under DATA_DIR (default: ./data).  Not designed for high
// concurrency — suitable for local development until Postgres is available.

export function getDataDir(): string {
  return process.env["DATA_DIR"] ?? join(process.cwd(), "data");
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
};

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

export async function readCollection<T>(filename: string): Promise<T[]> {
  const filePath = getDataFilePath(filename);
  await ensureDir(dirname(filePath));
  const legacyPath = getLegacyDataFilePath(filename);
  if (!existsSync(filePath) && existsSync(legacyPath)) {
    const raw = await readFile(legacyPath, "utf8");
    try {
      return JSON.parse(raw) as T[];
    } catch {
      return [];
    }
  }
  if (!existsSync(filePath)) return [];
  const raw = await readFile(filePath, "utf8");
  try {
    return JSON.parse(raw) as T[];
  } catch (err) {
    // Local dev hardening: if the process was interrupted mid-write, the JSON can
    // be truncated. Preserve the corrupt file for debugging and continue with
    // an empty collection so the server can recover.
    const suffix = new Date().toISOString().replace(/[:.]/g, "-");
    const corruptPath = `${filePath}.corrupt.${suffix}`;
    try {
      await rename(filePath, corruptPath);
    } catch {
      // If rename fails (e.g. file locked), fall through and treat as empty.
    }
    return [];
  }
}

export async function writeCollection<T>(filename: string, items: T[]): Promise<void> {
  const filePath = getDataFilePath(filename);
  await ensureDir(dirname(filePath));
  await writeFile(filePath, JSON.stringify(items, null, 2), "utf8");
}
