import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import {
  BIRD_BENCHMARK_VARIANT_IDS,
  type BirdBenchmarkVariantId,
} from "../apps/ai-agent-eval/src/infrastructure/benchmarks/bird-benchmark.config";
import { resolveBirdDatabaseDirPath } from "../apps/ai-agent-eval/src/infrastructure/benchmarks/bird-datasource-layout";
import {
  buildDuckDbFromCsv,
  buildDuckDbFromSQLite,
  duckdbSiblingPathFromSqlite,
} from "../apps/ai-agent-eval/src/infrastructure/duckdb/sqlite-to-duckdb";

type BenchmarkId =
  | BirdBenchmarkVariantId
  | "bird"
  | "wikisql"
  | "spider"
  | "spider2-lite"
  | "beaver";

type ConversionTarget = {
  benchmark: BenchmarkId;
  databaseId: string;
  sqlitePath: string;
  duckdbPath: string;
  csvDir?: string;
};

const benchmarkIds: BenchmarkId[] = [
  ...BIRD_BENCHMARK_VARIANT_IDS,
  "bird",
  "wikisql",
  "spider",
  "spider2-lite",
  "beaver",
];

function dataRoot(): string {
  const appDataRoot = resolve(
    process.cwd(),
    "apps",
    "ai-agent-eval",
    "data",
    "benchmark",
  );
  if (existsSync(appDataRoot)) return appDataRoot;

  return resolve(process.cwd(), "data", "benchmark");
}

function readFlag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  return process.argv[index + 1];
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

function requestedBenchmarks(): BenchmarkId[] {
  const value = readFlag("--benchmark");
  if (!value || value === "all") return benchmarkIds;
  if (benchmarkIds.includes(value as BenchmarkId)) return [value as BenchmarkId];
  throw new Error(
    `[benchmark-duckdb] unsupported benchmark "${value}". Use one of: ${benchmarkIds.join(", ")}, all`,
  );
}

async function listFiles(root: string): Promise<string[]> {
  if (!existsSync(root)) return [];

  const files: string[] = [];
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path)));
    } else if (entry.isFile()) {
      files.push(path);
    }
  }
  return files;
}

function targetFromPath(
  benchmark: BenchmarkId,
  sqlitePath: string,
): ConversionTarget {
  const fileName = sqlitePath.split(/[/\\]/).pop() ?? sqlitePath;
  const databaseId = fileName.replace(/\.(sqlite|db)$/i, "");
  return {
    benchmark,
    databaseId,
    sqlitePath,
    duckdbPath: duckdbSiblingPathFromSqlite(sqlitePath),
  };
}

async function discoverBirdTargets(
  variantId: BirdBenchmarkVariantId | "bird",
): Promise<ConversionTarget[]> {
  const benchmark: BenchmarkId =
    variantId === "bird" ? "bird-mini" : variantId;
  const root = resolveBirdDatabaseDirPath(variantId);
  if (!root) return [];

  const files = await listFiles(root);
  return files
    .filter((path) => /\.sqlite$/i.test(path))
    .map((path) => targetFromPath(benchmark, path))
    .sort((left, right) => left.databaseId.localeCompare(right.databaseId));
}

async function discoverAllBirdTargets(): Promise<ConversionTarget[]> {
  const groups = await Promise.all(
    BIRD_BENCHMARK_VARIANT_IDS.map((variantId) => discoverBirdTargets(variantId)),
  );
  return groups.flat();
}

async function discoverWikiSqlTargets(): Promise<ConversionTarget[]> {
  const root = resolve(dataRoot(), "wikisql", "data");
  const files = await listFiles(root);
  return files
    .filter((path) => /\.(db|sqlite)$/i.test(path))
    .map((path) => targetFromPath("wikisql", path))
    .sort((left, right) => left.databaseId.localeCompare(right.databaseId));
}

async function discoverSpiderTargets(): Promise<ConversionTarget[]> {
  const root = resolve(dataRoot(), "spider", "spider", "database");
  const files = await listFiles(root);
  return files
    .filter((path) => /\.sqlite$/i.test(path))
    .map((path) => targetFromPath("spider", path))
    .sort((left, right) => left.databaseId.localeCompare(right.databaseId));
}

async function discoverSpider2LiteTargets(): Promise<ConversionTarget[]> {
  const root = resolve(dataRoot(), "spider2-lite");
  const files = await listFiles(root);
  return files
    .filter((path) => /\.(db|sqlite)$/i.test(path))
    .map((path) => targetFromPath("spider2-lite", path))
    .sort((left, right) => left.databaseId.localeCompare(right.databaseId));
}

async function discoverBeaverTargets(): Promise<ConversionTarget[]> {
  const root = resolve(dataRoot(), "beaver");
  if (!existsSync(root)) return [];
  const datasets = await readdir(root, { withFileTypes: true });
  const targets: ConversionTarget[] = [];
  for (const dataset of datasets) {
    if (!dataset.isDirectory()) continue;
    const csvDir = resolve(root, dataset.name, "csv");
    if (!existsSync(csvDir)) continue;
    const duckdbPath = resolve(root, dataset.name, `${dataset.name}.duckdb`);
    targets.push({
      benchmark: "beaver",
      databaseId: dataset.name,
      sqlitePath: csvDir,
      duckdbPath,
      csvDir,
    });
  }
  return targets.sort((left, right) => left.databaseId.localeCompare(right.databaseId));
}

async function discoverTargets(
  benchmarks: BenchmarkId[],
  requestedDatabaseId?: string,
): Promise<ConversionTarget[]> {
  const targetGroups = await Promise.all(
    benchmarks.map(async (benchmark) => {
      if (benchmark === "bird") return discoverAllBirdTargets();
      if (
        benchmark === "bird-mini" ||
        benchmark === "bird-dev" ||
        benchmark === "bird-train"
      ) {
        return discoverBirdTargets(benchmark);
      }
      if (benchmark === "wikisql") return discoverWikiSqlTargets();
      if (benchmark === "spider") return discoverSpiderTargets();
      if (benchmark === "spider2-lite") return discoverSpider2LiteTargets();
      return discoverBeaverTargets();
    }),
  );

  const targets = targetGroups.flat();
  return requestedDatabaseId
    ? targets.filter((target) => target.databaseId === requestedDatabaseId)
    : targets;
}

async function convertTarget(target: ConversionTarget) {
  if (target.benchmark === "beaver" && target.csvDir) {
    return buildDuckDbFromCsv({
      csvDir: target.csvDir,
      duckdbPath: target.duckdbPath,
      databaseId: target.databaseId,
      allVarchar: true,
    });
  }

  const baseParams = {
    sqlitePath: target.sqlitePath,
    duckdbPath: target.duckdbPath,
    databaseId: target.databaseId,
  };

  if (target.benchmark === "wikisql") {
    return buildDuckDbFromSQLite({
      ...baseParams,
      allVarchar: true,
    });
  }

  try {
    return await buildDuckDbFromSQLite(baseParams);
  } catch (error) {
    const isBirdBenchmark =
      target.benchmark === "bird" ||
      target.benchmark === "bird-mini" ||
      target.benchmark === "bird-dev" ||
      target.benchmark === "bird-train";

    if (!isBirdBenchmark && target.benchmark !== "spider") throw error;

    console.warn(
      `[benchmark-duckdb] retrying  ${target.benchmark}:${target.databaseId} with VARCHAR-safe import: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return buildDuckDbFromSQLite({
      ...baseParams,
      allVarchar: true,
      allowEmpty: target.benchmark === "spider",
    });
  }
}

async function main(): Promise<void> {
  const benchmarks = requestedBenchmarks();
  const databaseId = readFlag("--database");
  const force = hasFlag("--force");
  const targets = await discoverTargets(benchmarks, databaseId);

  if (targets.length === 0) {
    throw new Error(
      `[benchmark-duckdb] no SQLite databases found for ${benchmarks.join(", ")}${
        databaseId ? ` database ${databaseId}` : ""
      }. Spider2-lite has no local SQLite files in this checkout; BEAVER requires MySQL dumps exported to <dataset>/csv/.`,
    );
  }

  let converted = 0;
  let skipped = 0;
  let failed = 0;

  console.log(
    `[benchmark-duckdb] scanning ${targets.length} database(s) for ${benchmarks.join(", ")}`,
  );

  for (const target of targets) {
    const label = `${target.benchmark}:${target.databaseId}`;
    if (!force && existsSync(target.duckdbPath)) {
      skipped += 1;
      console.log(`[benchmark-duckdb] skipped   ${label} -> ${target.duckdbPath}`);
      continue;
    }

    try {
      const summary = await convertTarget(target);
      converted += 1;
      console.log(
        `[benchmark-duckdb] converted ${label} -> ${summary.duckdbPath} (${summary.tableCount} tables, ${summary.rowCount} rows)`,
      );
    } catch (error) {
      failed += 1;
      console.error(
        `[benchmark-duckdb] failed    ${label}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  console.log("");
  console.log(
    JSON.stringify(
      {
        benchmarks,
        requestedDatabaseId: databaseId ?? null,
        total: targets.length,
        converted,
        skipped,
        failed,
        overwrite: force,
      },
      null,
      2,
    ),
  );

  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(
    `[benchmark-duckdb] failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
