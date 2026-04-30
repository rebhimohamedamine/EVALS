import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";

// ─── JSON File Store ──────────────────────────────────────────────────────────
// Flat-file persistence layer. Each collection is stored as a JSON array in
// its own file under DATA_DIR (default: ./data).  Not designed for high
// concurrency — suitable for local development until Postgres is available.

export function getDataDir(): string {
  return process.env["DATA_DIR"] ?? join(process.cwd(), "data");
}

async function ensureDir(dir: string): Promise<void> {
  if (!existsSync(dir)) {
    await mkdir(dir, { recursive: true });
  }
}

export async function readCollection<T>(filename: string): Promise<T[]> {
  const dir = getDataDir();
  await ensureDir(dir);
  const filePath = join(dir, filename);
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
  const dir = getDataDir();
  await ensureDir(dir);
  const filePath = join(dir, filename);
  await writeFile(filePath, JSON.stringify(items, null, 2), "utf8");
}
