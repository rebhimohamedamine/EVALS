import { existsSync } from "node:fs";
import { resolve } from "node:path";

export function duckdbSiblingFromSqlitePath(sqlitePath: string): string {
  return sqlitePath.replace(/\.sqlite$/i, ".duckdb");
}

function birdBenchmarkRoots(metadata: Record<string, unknown>): string[] {
  const roots: string[] = [];
  const datasourceRoot = metadata["datasourceRoot"];
  if (typeof datasourceRoot === "string" && datasourceRoot.length > 0) {
    roots.push(datasourceRoot);
  }

  for (const envKey of [
    "BIRD_DATA_DIR",
    "BIRD_SQLITE_ROOT",
    "BIRD_DATASET_ROOT",
    "BIRD_DB_ROOT",
    "BIRD_DATASOURCE_ROOT",
    "QWERY_EVAL_BIRD_ROOT",
  ] as const) {
    const value = process.env[envKey];
    if (value) roots.push(value);
  }

  const evalsBenchmarkRoot = resolve(
    process.cwd(),
    "..",
    "..",
    "evals",
    "apps",
    "ai-agent-eval",
    "data",
    "benchmark",
  );
  const variantId = metadata["benchmarkId"];
  if (variantId === "bird-mini" || variantId === "bird") {
    roots.push(resolve(evalsBenchmarkRoot, "bird-mini"));
  } else if (variantId === "bird-dev") {
    roots.push(resolve(evalsBenchmarkRoot, "bird-dev"));
  } else if (variantId === "bird-train") {
    roots.push(resolve(evalsBenchmarkRoot, "bird-train"));
  } else {
    roots.push(
      resolve(evalsBenchmarkRoot, "bird-dev"),
      resolve(evalsBenchmarkRoot, "bird-mini"),
      resolve(evalsBenchmarkRoot, "bird-train"),
    );
  }

  return [...new Set(roots)];
}

export function resolveBirdDuckdbDatabasePath(
  metadata: Record<string, unknown>,
): string | null {
  const explicit = metadata["duckdbPath"];
  if (typeof explicit === "string" && explicit.length > 0 && existsSync(explicit)) {
    return explicit;
  }

  for (const sqliteKey of ["sqlitePath", "datasourcePath"] as const) {
    const sqlitePath = metadata[sqliteKey];
    if (typeof sqlitePath === "string" && sqlitePath.length > 0) {
      const sibling = duckdbSiblingFromSqlitePath(sqlitePath);
      if (existsSync(sibling)) return sibling;
    }
  }

  const birdDbId = metadata["birdDbId"] ?? metadata["benchmarkTask"];
  if (typeof birdDbId !== "string" || birdDbId.length === 0) return null;

  for (const root of birdBenchmarkRoots(metadata)) {
    const normalized = resolve(root, "database", birdDbId, `${birdDbId}.duckdb`);
    if (existsSync(normalized)) return normalized;

    const legacy = resolve(
      root,
      "dev_databases",
      birdDbId,
      `${birdDbId}.duckdb`,
    );
    if (existsSync(legacy)) return legacy;
  }

  return null;
}
