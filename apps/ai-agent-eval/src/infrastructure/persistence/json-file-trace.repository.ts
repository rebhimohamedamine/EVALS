import type {
  TraceRepository,
  ListTracesFilter,
} from "../../domain/ports/trace-repository.port";
import type { Trace, TraceId, TraceStep } from "../../domain/trace";
import { matchesProjectFilter } from "./project-id-aliases";
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readCollection, getDataDir } from "./json-file-store";

const LEGACY_FILE = "traces.json";
const TRACE_ITEMS_DIR = "items";

// ─── Date revival ─────────────────────────────────────────────────────────────

function reviveStep(s: TraceStep): TraceStep {
  return {
    ...s,
    startedAt: new Date(s.startedAt as unknown as string),
    endedAt: new Date(s.endedAt as unknown as string),
  };
}

function reviveTrace(raw: Trace): Trace {
  return {
    ...raw,
    startedAt: new Date(raw.startedAt as unknown as string),
    endedAt: raw.endedAt ? new Date(raw.endedAt as unknown as string) : null,
    steps: raw.steps.map(reviveStep),
  };
}

// ─── Repository ───────────────────────────────────────────────────────────────

export class JsonFileTraceRepository implements TraceRepository {
  async save(trace: Trace): Promise<void> {
    await writeTraceFile(trace);
  }

  async findById(id: TraceId, apiKey: string): Promise<Trace | null> {
    const trace = await readTraceFile(id);
    if (trace) {
      return trace.apiKey === apiKey ? trace : null;
    }

    const legacy = await this.loadLegacyAll();
    return legacy.find((t) => t.id === id && t.apiKey === apiKey) ?? null;
  }

  async list(apiKey: string, filter?: ListTracesFilter): Promise<Trace[]> {
    let results = (await this.loadAll()).filter((t) => t.apiKey === apiKey);

    if (filter?.projectId) {
      results = results.filter((t) =>
        matchesProjectFilter(t.projectId, filter.projectId!),
      );
    }
    if (filter?.conversationId) {
      results = results.filter((t) => t.conversationId === filter.conversationId);
    }
    if (filter?.status) {
      results = results.filter((t) => t.status === filter.status);
    }
    if (filter?.since) {
      results = results.filter((t) => t.startedAt >= filter.since!);
    }

    results.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());

    const offset = filter?.offset ?? 0;
    const limit = filter?.limit ?? 50;
    return results.slice(offset, offset + limit);
  }

  private async loadAll(): Promise<Trace[]> {
    const byId = new Map<string, Trace>();
    for (const trace of await this.loadLegacyAll()) {
      byId.set(trace.id, trace);
    }
    for (const trace of await readTraceFiles()) {
      byId.set(trace.id, trace);
    }
    return Array.from(byId.values());
  }

  private async loadLegacyAll(): Promise<Trace[]> {
    const raw = await readCollection<Trace>(LEGACY_FILE);
    return raw.map(reviveTrace);
  }
}

function tracesDir(): string {
  return join(getDataDir(), "traces");
}

function traceItemsDir(): string {
  return join(tracesDir(), TRACE_ITEMS_DIR);
}

function traceFileName(id: TraceId | string): string {
  return `${String(id).replace(/[^a-zA-Z0-9_-]/g, "_")}.json`;
}

function traceFilePath(id: TraceId | string): string {
  return join(traceItemsDir(), traceFileName(id));
}

async function readTraceFile(id: TraceId): Promise<Trace | null> {
  const path = traceFilePath(id);
  if (!existsSync(path)) return null;
  const raw = await readFile(path, "utf8");
  return reviveTrace(JSON.parse(raw) as Trace);
}

async function readTraceFiles(): Promise<Trace[]> {
  const dir = traceItemsDir();
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const traces: Trace[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    try {
      const raw = await readFile(join(dir, entry.name), "utf8");
      traces.push(reviveTrace(JSON.parse(raw) as Trace));
    } catch {
      // Skip a bad per-trace file. Other traces remain readable.
    }
  }

  return traces;
}

async function writeTraceFile(trace: Trace): Promise<void> {
  const dir = traceItemsDir();
  await mkdir(dir, { recursive: true });

  const path = traceFilePath(trace.id);
  const suffix = `${Date.now()}-${process.pid}-${Math.random()
    .toString(36)
    .slice(2)}`;
  const tmpPath = join(dir, `.${traceFileName(trace.id)}.${suffix}.tmp`);
  const serialized = JSON.stringify(trace, null, 2);

  await writeFile(tmpPath, serialized, "utf8");
  await replaceFile(tmpPath, path);
}

async function replaceFile(tmpPath: string, path: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await rename(tmpPath, path);
      return;
    } catch (err) {
      if (!isFileLockError(err)) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }

  await copyFile(tmpPath, path);
  await unlink(tmpPath).catch(() => void 0);
}

function isFileLockError(err: unknown): boolean {
  return (
    err instanceof Error &&
    "code" in err &&
    ((err as { code?: unknown }).code === "EPERM" ||
      (err as { code?: unknown }).code === "EBUSY")
  );
}
