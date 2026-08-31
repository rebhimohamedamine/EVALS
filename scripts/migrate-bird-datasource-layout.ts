import { existsSync } from "node:fs";
import { cp, mkdir, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import {
  BIRD_BENCHMARK_VARIANT_IDS,
  BIRD_BENCHMARK_VARIANTS,
} from "../apps/ai-agent-eval/src/infrastructure/benchmarks/bird-benchmark.config";
import {
  BIRD_ON_DISK_DATABASE_DIR,
  normalizeBirdDatabaseLayout,
} from "../apps/ai-agent-eval/src/infrastructure/benchmarks/bird-database-normalize";
import { findBirdDatabaseDirParent } from "../apps/ai-agent-eval/src/infrastructure/benchmarks/bird-datasource-layout";

function dataRoot(): string {
  return resolve(
    import.meta.dirname,
    "../apps/ai-agent-eval/data/benchmark",
  );
}

async function migrateVariant(variantId: (typeof BIRD_BENCHMARK_VARIANT_IDS)[number]) {
  const variant = BIRD_BENCHMARK_VARIANTS[variantId];
  const targetDir = variant.dataDir;
  const legacyRoots = [
    resolve(dataRoot(), "bird", "datasources", `${variant.id.replace("bird-", "bird-")}-dev`),
    resolve(dataRoot(), "bird", "datasources", "bird-mini-dev"),
    resolve(dataRoot(), "bird", "datasources", "bird-dev"),
    resolve(dataRoot(), "bird", "datasources", "bird-train"),
    resolve(dataRoot(), variant.id),
  ];

  let migrated = 0;
  for (const legacyRoot of legacyRoots) {
    if (!existsSync(legacyRoot)) continue;
    const archiveParent = findBirdDatabaseDirParent(
      legacyRoot,
      variant.archiveDatabaseDir,
    );
    if (!archiveParent) continue;

    await mkdir(targetDir, { recursive: true });
    const result = await normalizeBirdDatabaseLayout({
      dataDir: targetDir,
      archiveDatabaseDir: variant.archiveDatabaseDir,
    });
    if (result.normalized > 0) {
      migrated += result.normalized;
      console.log(`[migrate-bird] ${variantId}: normalized ${result.normalized} database(s)`);
    }
  }

  const databaseRoot = resolve(targetDir, BIRD_ON_DISK_DATABASE_DIR);
  if (!existsSync(databaseRoot) && existsSync(resolve(dataRoot(), "bird", "datasources"))) {
    const packageName =
      variantId === "bird-mini"
        ? "bird-mini-dev"
        : variantId === "bird-dev"
          ? "bird-dev"
          : "bird-train";
    const legacyPackage = resolve(dataRoot(), "bird", "datasources", packageName);
    if (existsSync(legacyPackage)) {
      await cp(legacyPackage, resolve(targetDir, "_legacy-copy"), { recursive: true });
      const nested = findBirdDatabaseDirParent(
        resolve(targetDir, "_legacy-copy"),
        variant.archiveDatabaseDir,
      );
      if (nested) {
        const result = await normalizeBirdDatabaseLayout({
          dataDir: targetDir,
          archiveDatabaseDir: variant.archiveDatabaseDir,
        });
        migrated += result.normalized;
      }
    }
  }

  if (existsSync(databaseRoot)) {
    const entries = await readdir(databaseRoot, { withFileTypes: true });
    console.log(
      `[migrate-bird] ${variantId}: ${entries.filter((entry) => entry.isDirectory()).length} database folder(s) at ${databaseRoot}`,
    );
  } else {
    console.log(`[migrate-bird] ${variantId}: nothing to migrate`);
  }

  return migrated;
}

async function main() {
  let total = 0;
  for (const variantId of BIRD_BENCHMARK_VARIANT_IDS) {
    total += await migrateVariant(variantId);
  }
  console.log(`[migrate-bird] done (${total} database folder(s) normalized)`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
