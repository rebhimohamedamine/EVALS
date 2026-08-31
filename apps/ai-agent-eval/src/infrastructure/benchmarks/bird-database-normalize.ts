import { existsSync, readdirSync, statSync } from "node:fs";
import { cp, mkdir, readdir, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  findBirdDatabaseDirParent,
  type BirdArchiveDatabaseDir,
} from "./bird-datasource-layout";

export type { BirdArchiveDatabaseDir };

export const BIRD_ON_DISK_DATABASE_DIR = "database";

async function copyDirectory(source: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true });
  await cp(source, destination, { recursive: true, force: true });
}

export async function normalizeBirdDatabaseLayout(params: {
  dataDir: string;
  archiveDatabaseDir: BirdArchiveDatabaseDir;
}): Promise<{ normalized: number; datasourceRoot: string }> {
  const databaseRoot = resolve(params.dataDir, BIRD_ON_DISK_DATABASE_DIR);
  await mkdir(databaseRoot, { recursive: true });

  const archiveParent = findBirdDatabaseDirParent(
    params.dataDir,
    params.archiveDatabaseDir,
  );
  if (!archiveParent) {
    return { normalized: 0, datasourceRoot: params.dataDir };
  }

  const archivePath = resolve(archiveParent, params.archiveDatabaseDir);
  const entries = await readdir(archivePath, { withFileTypes: true });
  let normalized = 0;

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const sourceDir = resolve(archivePath, entry.name);
    const targetDir = resolve(databaseRoot, entry.name);
    const sqlitePath = resolve(targetDir, `${entry.name}.sqlite`);
    const existingSqlite = resolve(sourceDir, `${entry.name}.sqlite`);

    if (existsSync(sqlitePath)) {
      normalized += 1;
      continue;
    }

    if (!existsSync(existingSqlite)) {
      continue;
    }

    await copyDirectory(sourceDir, targetDir);
    normalized += 1;
  }

  return { normalized, datasourceRoot: params.dataDir };
}

export function birdSqliteRelativePath(databaseId: string): string {
  return `${BIRD_ON_DISK_DATABASE_DIR}/${databaseId}/${databaseId}.sqlite`;
}

export function birdDescriptionRelativePath(databaseId: string): string {
  return `${BIRD_ON_DISK_DATABASE_DIR}/${databaseId}/database_description`;
}

export function hasNormalizedBirdDatabasesSync(
  dataDir: string,
  tasks: Iterable<string>,
): boolean {
  const taskList = [...tasks];
  const databaseRoot = resolve(dataDir, BIRD_ON_DISK_DATABASE_DIR);
  if (!existsSync(databaseRoot)) return false;

  if (taskList.length === 0) {
    try {
      return readdirSync(databaseRoot, { withFileTypes: true }).some(
        (entry) => entry.isDirectory(),
      );
    } catch {
      return false;
    }
  }

  for (const task of taskList) {
    const sqlitePath = resolve(databaseRoot, task, `${task}.sqlite`);
    if (!existsSync(sqlitePath)) {
      return false;
    }
  }

  return true;
}

export async function hasNormalizedBirdDatabases(
  dataDir: string,
  tasks: Iterable<string>,
): Promise<boolean> {
  const taskList = [...tasks];
  const databaseRoot = resolve(dataDir, BIRD_ON_DISK_DATABASE_DIR);
  if (!existsSync(databaseRoot)) return false;

  if (taskList.length === 0) {
    const entries = await readdir(databaseRoot, { withFileTypes: true });
    return entries.some((entry) => entry.isDirectory());
  }

  for (const task of taskList) {
    const sqlitePath = resolve(databaseRoot, task, `${task}.sqlite`);
    if (!existsSync(sqlitePath)) {
      return false;
    }
  }

  return true;
}

export async function countNormalizedBirdDatabases(dataDir: string): Promise<number> {
  const databaseRoot = resolve(dataDir, BIRD_ON_DISK_DATABASE_DIR);
  if (!existsSync(databaseRoot)) return 0;

  const entries = await readdir(databaseRoot, { withFileTypes: true });
  let count = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const sqlitePath = resolve(databaseRoot, entry.name, `${entry.name}.sqlite`);
    if (existsSync(sqlitePath)) {
      count += 1;
    }
  }
  return count;
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

export function birdDatabaseDescriptionPath(
  dataDir: string,
  databaseId: string,
): string {
  return resolve(dataDir, birdDescriptionRelativePath(databaseId));
}
