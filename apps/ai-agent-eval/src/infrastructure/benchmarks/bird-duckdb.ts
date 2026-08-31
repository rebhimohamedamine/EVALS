import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildDuckDbFromSQLite,
  duckdbSiblingPathFromSqlite,
} from "../duckdb/sqlite-to-duckdb";
import { BIRD_ON_DISK_DATABASE_DIR } from "./bird-database-normalize";

export function listBirdSqlitePaths(
  datasourceRoot: string,
  databaseIds?: Iterable<string>,
): string[] {
  const base = resolve(datasourceRoot, BIRD_ON_DISK_DATABASE_DIR);
  if (!existsSync(base)) return [];

  const ids = databaseIds
    ? [...new Set(databaseIds)]
    : readdirSync(base, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);

  const paths: string[] = [];
  for (const databaseId of ids) {
    const sqlitePath = resolve(base, databaseId, `${databaseId}.sqlite`);
    if (existsSync(sqlitePath)) {
      paths.push(sqlitePath);
    }
  }

  return paths.sort((left, right) => left.localeCompare(right));
}

export async function ensureBirdDuckDbForSqlite(sqlitePath: string): Promise<string> {
  const duckdbPath = duckdbSiblingPathFromSqlite(sqlitePath);
  if (existsSync(duckdbPath)) {
    return duckdbPath;
  }

  try {
    await buildDuckDbFromSQLite({ sqlitePath, duckdbPath });
  } catch {
    await buildDuckDbFromSQLite({ sqlitePath, duckdbPath, allVarchar: true });
  }

  return duckdbPath;
}

export async function ensureBirdDuckDbDatabases(params: {
  datasourceRoot: string;
  databaseIds: Iterable<string>;
  onProgress?: (
    current: number,
    total: number,
    databaseId: string,
    action: "skip" | "convert",
  ) => void;
}): Promise<{ converted: number; skipped: number }> {
  const sqlitePaths = listBirdSqlitePaths(
    params.datasourceRoot,
    params.databaseIds,
  );

  let converted = 0;
  let skipped = 0;
  const total = sqlitePaths.length;

  for (const [index, sqlitePath] of sqlitePaths.entries()) {
    const databaseId = sqlitePath.split(/[/\\]/).slice(-2, -1)[0] ?? sqlitePath;

    const duckdbPath = duckdbSiblingPathFromSqlite(sqlitePath);
    if (existsSync(duckdbPath)) {
      skipped += 1;
      params.onProgress?.(index + 1, total, databaseId, "skip");
      continue;
    }

    params.onProgress?.(index + 1, total, databaseId, "convert");
    await ensureBirdDuckDbForSqlite(sqlitePath);
    converted += 1;
  }

  return { converted, skipped };
}
