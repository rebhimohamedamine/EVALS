import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import {
  BIRD_BENCHMARK_VARIANT_IDS,
  type BirdBenchmarkVariantId,
  getBirdBenchmarkVariant,
} from "../apps/ai-agent-eval/src/infrastructure/benchmarks/bird-benchmark.config";
import { resolveBirdDatabaseDirPath } from "../apps/ai-agent-eval/src/infrastructure/benchmarks/bird-datasource-layout";
import {
  buildDuckDbFromSQLite,
  duckdbSiblingPathFromSqlite,
} from "../apps/ai-agent-eval/src/infrastructure/duckdb/sqlite-to-duckdb";

type ConversionTarget = {
  databaseId: string;
  sqlitePath: string;
  duckdbPath: string;
};

function defaultBirdDatasourceRoot(variantId: BirdBenchmarkVariantId = "bird-mini"): string {
  const resolved = resolveBirdDatabaseDirPath(variantId);
  if (resolved) return resolved;

  const variant = getBirdBenchmarkVariant(variantId);
  if (!variant) {
    throw new Error(`[bird-duckdb] unsupported variant "${variantId}"`);
  }
  return resolve(variant.dataDir, "database");
}

function readVariantFlag(): BirdBenchmarkVariantId {
  const value = readFlag("--variant") ?? "bird-mini";
  if (value === "bird") return "bird-mini";
  if (BIRD_BENCHMARK_VARIANT_IDS.includes(value as BirdBenchmarkVariantId)) {
    return value as BirdBenchmarkVariantId;
  }
  throw new Error(
    `[bird-duckdb] unsupported variant "${value}". Use one of: ${BIRD_BENCHMARK_VARIANT_IDS.join(", ")}, bird`,
  );
}

function readFlag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  return process.argv[index + 1];
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

async function discoverTargets(
  root: string,
  requestedDatabaseId?: string,
): Promise<ConversionTarget[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const directories = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => !requestedDatabaseId || name === requestedDatabaseId)
    .sort();

  const targets: ConversionTarget[] = [];
  for (const databaseId of directories) {
    const sqlitePath = resolve(root, databaseId, `${databaseId}.sqlite`);
    if (!existsSync(sqlitePath)) {
      console.warn(`[bird-duckdb] skipping ${databaseId}: missing ${sqlitePath}`);
      continue;
    }
    targets.push({
      databaseId,
      sqlitePath,
      duckdbPath: duckdbSiblingPathFromSqlite(sqlitePath),
    });
  }
  return targets;
}

async function main(): Promise<void> {
  const databaseId = readFlag("--database");
  const variantId = readVariantFlag();
  const datasourceRoot = resolve(
    readFlag("--root") ?? defaultBirdDatasourceRoot(variantId),
  );
  const force = hasFlag("--force");

  if (!existsSync(datasourceRoot)) {
    throw new Error(
      `[bird-duckdb] datasource root does not exist: ${datasourceRoot}`,
    );
  }

  const targets = await discoverTargets(datasourceRoot, databaseId);
  if (targets.length === 0) {
    throw new Error(
      databaseId
        ? `[bird-duckdb] no BIRD SQLite database found for ${databaseId}`
        : `[bird-duckdb] no BIRD SQLite databases found under ${datasourceRoot}`,
    );
  }

  let converted = 0;
  let skipped = 0;
  let failed = 0;

  console.log(
    `[bird-duckdb] scanning ${targets.length} database(s) under ${datasourceRoot}`,
  );

  for (const target of targets) {
    if (!force && existsSync(target.duckdbPath)) {
      skipped += 1;
      console.log(
        `[bird-duckdb] skipped   ${target.databaseId} -> ${target.duckdbPath}`,
      );
      continue;
    }

    try {
      const summary = await buildDuckDbFromSQLite({
        sqlitePath: target.sqlitePath,
        duckdbPath: target.duckdbPath,
        databaseId: target.databaseId,
      });
      converted += 1;
      console.log(
        `[bird-duckdb] converted ${target.databaseId} -> ${summary.duckdbPath} (${summary.tableCount} tables, ${summary.rowCount} rows)`,
      );
    } catch (error) {
      failed += 1;
      console.error(
        `[bird-duckdb] failed    ${target.databaseId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  console.log("");
  console.log(
    JSON.stringify(
      {
        datasourceRoot,
        variant: variantId,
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

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(
    `[bird-duckdb] failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
