import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  BIRD_BENCHMARK_VARIANTS,
  getBirdBenchmarkVariant,
  type BirdBenchmarkVariantId,
} from "./bird-benchmark.config";
import { BIRD_ON_DISK_DATABASE_DIR } from "./bird-database-normalize";
import { resolveBirdDataDir } from "./bird-datasource-layout";

export function birdSqliteDatasourceRoots(variantId?: string | null): string[] {
  const variantRoots = (
    Object.keys(BIRD_BENCHMARK_VARIANTS) as BirdBenchmarkVariantId[]
  ).map((variantId) => resolveBirdDataDir(BIRD_BENCHMARK_VARIANTS[variantId], null));

  const roots = [
    process.env["BIRD_SQLITE_ROOT"],
    process.env["BIRD_DATASET_ROOT"],
    process.env["BIRD_DB_ROOT"],
    process.env["BIRD_DATASOURCE_ROOT"],
    process.env["QWERY_EVAL_BIRD_ROOT"],
    ...variantRoots,
  ];

  const unique = [...new Set(roots.filter((root): root is string => Boolean(root)))];
  const normalizedVariant =
    variantId === "bird" ? "bird-mini" : variantId;
  const variant = getBirdBenchmarkVariant(normalizedVariant ?? "");
  if (!variant) return unique;

  const preferred = resolveBirdDataDir(variant, null);
  return [preferred, ...unique.filter((root) => root !== preferred)];
}

/** BIRD execution metrics (execution_accuracy, bird EX) run against SQLite, not DuckDB. */
export function resolveBirdSqliteDatabasePath(params: {
  databaseId: string;
  rawPath?: string | null;
  variantId?: string | null;
}): string | null {
  const candidates = [
    params.rawPath,
    ...birdSqliteDatasourceRoots(params.variantId).map((root) =>
      resolve(
        root,
        BIRD_ON_DISK_DATABASE_DIR,
        params.databaseId,
        `${params.databaseId}.sqlite`,
      ),
    ),
  ].filter((candidate): candidate is string => Boolean(candidate));

  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}
