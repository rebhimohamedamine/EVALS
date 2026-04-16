import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { getDataDir, readCollection, writeCollection } from "../infrastructure/persistence/json-file-store";

type TraceRecord = {
  id?: string;
  apiKey?: string;
  startedAt?: string | null;
  [key: string]: unknown;
};

const TRACES_FILE = "traces.json";
const FALLBACK_API_KEY = process.env["DASHBOARD_API_KEY"] ?? "local-dev";

function resolveBackupPath(rawPath: string): string {
  return isAbsolute(rawPath) ? rawPath : join(process.cwd(), rawPath);
}

function asTraceArray(input: unknown): TraceRecord[] {
  if (!Array.isArray(input)) {
    throw new Error("[import-traces-backup] Backup file must contain a JSON array.");
  }
  return input as TraceRecord[];
}

function parseDateValue(value: unknown): number {
  if (typeof value !== "string" || value.length === 0) return 0;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

async function main(): Promise<void> {
  const backupPathArg = process.argv[2];
  const dryRun = process.argv.includes("--dry-run");
  const preferBackup = process.argv.includes("--prefer-backup");

  if (!backupPathArg) {
    throw new Error(
      "[import-traces-backup] Usage: bun run src/scripts/import-traces-backup.ts <path-to-backup-traces.json> [--dry-run] [--prefer-backup]",
    );
  }

  const backupPath = resolveBackupPath(backupPathArg);
  const rawBackup = await readFile(backupPath, "utf8");
  const backupTraces = asTraceArray(JSON.parse(rawBackup));
  const currentTraces = await readCollection<TraceRecord>(TRACES_FILE);

  const mergedById = new Map<string, TraceRecord>();
  let invalidBackupRecords = 0;
  let replaced = 0;
  let added = 0;

  for (const trace of currentTraces) {
    if (typeof trace.id !== "string" || trace.id.length === 0) continue;
    mergedById.set(trace.id, trace);
  }

  for (const trace of backupTraces) {
    if (typeof trace?.id !== "string" || trace.id.length === 0) {
      invalidBackupRecords += 1;
      continue;
    }

    const normalized: TraceRecord = {
      ...trace,
      apiKey:
        typeof trace.apiKey === "string" && trace.apiKey.length > 0
          ? trace.apiKey
          : FALLBACK_API_KEY,
    };

    if (mergedById.has(trace.id)) {
      if (preferBackup) {
        mergedById.set(trace.id, normalized);
        replaced += 1;
      }
      continue;
    }

    mergedById.set(trace.id, normalized);
    added += 1;
  }

  const mergedTraces = [...mergedById.values()].sort(
    (a, b) => parseDateValue(b.startedAt) - parseDateValue(a.startedAt),
  );

  if (!dryRun) {
    await writeCollection(TRACES_FILE, mergedTraces);
  }

  console.log("[import-traces-backup] complete");
  console.log(
    JSON.stringify(
      {
        dataDir: getDataDir(),
        backupPath,
        dryRun,
        preferBackup,
        currentCount: currentTraces.length,
        backupCount: backupTraces.length,
        added,
        replaced,
        invalidBackupRecords,
        finalCount: mergedTraces.length,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error("[import-traces-backup] failed", error);
  process.exit(1);
});
