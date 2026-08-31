import { existsSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import {
  getBirdBenchmarkVariant,
  type BirdBenchmarkVariant,
  type BirdBenchmarkVariantId,
  type BirdArchiveDatabaseDir,
} from "./bird-benchmark.config";
import {
  BIRD_ON_DISK_DATABASE_DIR,
  hasNormalizedBirdDatabases,
  hasNormalizedBirdDatabasesSync,
} from "./bird-database-normalize";

export type { BirdArchiveDatabaseDir };

export function findBirdDatabaseDirParent(
  searchRoot: string,
  databaseDir: BirdArchiveDatabaseDir,
  maxDepth = 4,
): string | null {
  if (!existsSync(searchRoot)) return null;

  const databasePath = resolve(searchRoot, databaseDir);
  if (existsSync(databasePath)) {
    try {
      if (statSync(databasePath).isDirectory()) {
        return searchRoot;
      }
    } catch {
      // ignore unreadable paths
    }
  }

  if (maxDepth <= 0) return null;

  let entries;
  try {
    entries = readdirSync(searchRoot, { withFileTypes: true });
  } catch {
    return null;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = findBirdDatabaseDirParent(
      resolve(searchRoot, entry.name),
      databaseDir,
      maxDepth - 1,
    );
    if (found) return found;
  }

  return null;
}

export function resolveBirdDataDir(
  variant: BirdBenchmarkVariant,
  configuredRoot: string | null = null,
  tasks: Iterable<string> = [],
): string {
  const candidates = [configuredRoot, variant.dataDir].filter(
    (root): root is string => typeof root === "string",
  );

  for (const candidate of [...new Set(candidates)]) {
    if (hasNormalizedBirdDatabasesSync(candidate, tasks)) {
      return candidate;
    }
  }

  for (const candidate of [...new Set(candidates)]) {
    if (existsSync(resolve(candidate, BIRD_ON_DISK_DATABASE_DIR))) {
      return candidate;
    }
  }

  return configuredRoot ?? variant.dataDir;
}

export function resolveBirdDatabaseDirPath(
  variantId: BirdBenchmarkVariantId | "bird",
  configuredRoot?: string | null,
): string | null {
  const variant = getBirdBenchmarkVariant(variantId);
  if (!variant) return null;

  const dataDir = resolveBirdDataDir(variant, configuredRoot ?? null);
  const databaseDirPath = resolve(dataDir, BIRD_ON_DISK_DATABASE_DIR);
  return existsSync(databaseDirPath) ? databaseDirPath : null;
}

export async function birdDatabasesReady(
  dataDir: string,
  tasks: Iterable<string>,
): Promise<boolean> {
  return hasNormalizedBirdDatabases(dataDir, tasks);
}
