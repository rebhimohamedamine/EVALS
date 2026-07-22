import postgres from "postgres";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getClickHouseClient } from "../infrastructure/clickhouse/client";
import {
  normalizeTraceForClickHouse,
  traceStepsToSpanRows,
  traceToSummaryRow,
} from "../infrastructure/clickhouse/trace-mapper";
import { getDataDir } from "../infrastructure/persistence/json-file-store";
import type { Trace, TraceStep } from "../domain/trace";

const BATCH_SIZE = 100;

async function loadTracesFromPostgres(): Promise<Trace[]> {
  const databaseUrl = process.env["DATABASE_URL"]?.trim();
  if (!databaseUrl) return [];

  const sql = postgres(databaseUrl, { max: 1 });
  try {
    const rows = await sql<
      {
        id: string;
        conversation_id: string;
        project_id: string;
        agent_version: string;
        model_name: string;
        input: unknown;
        output: unknown;
        status: string;
        error: string | null;
        total_latency_ms: string;
        total_prompt_tokens: string;
        total_completion_tokens: string;
        total_tokens: string;
        metadata: Record<string, unknown>;
        api_key: string;
        started_at: Date;
        ended_at: Date | null;
      }[]
    >`SELECT * FROM traces ORDER BY started_at ASC`;

    const traces: Trace[] = [];
    for (const row of rows) {
      const stepRows = await sql<
        {
          id: string;
          trace_id: string;
          parent_step_id: string | null;
          sequence: string;
          type: string;
          name: string;
          input: unknown;
          output: unknown;
          error: string | null;
          latency_ms: string;
          prompt_tokens: string | null;
          completion_tokens: string | null;
          total_tokens: string | null;
          metadata: Record<string, unknown>;
          started_at: Date;
          ended_at: Date;
        }[]
      >`SELECT * FROM trace_steps WHERE trace_id = ${row.id} ORDER BY sequence ASC`;

      traces.push(reviveTrace({
        id: row.id as Trace["id"],
        projectId: row.project_id,
        conversationId: row.conversation_id,
        agentVersion: row.agent_version,
        modelName: row.model_name,
        input: row.input,
        output: row.output,
        status: row.status as Trace["status"],
        error: row.error,
        totalLatencyMs: Number(row.total_latency_ms),
        totalTokenUsage: {
          promptTokens: Number(row.total_prompt_tokens),
          completionTokens: Number(row.total_completion_tokens),
          totalTokens: Number(row.total_tokens),
        },
        metadata: row.metadata,
        apiKey: row.api_key,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        steps: stepRows.map((step) => ({
          id: step.id as Trace["steps"][number]["id"],
          traceId: row.id as Trace["id"],
          parentId: step.parent_step_id,
          sequence: Number(step.sequence),
          type: step.type as Trace["steps"][number]["type"],
          name: step.name,
          input: step.input,
          output: step.output,
          error: step.error,
          latencyMs: Number(step.latency_ms),
          tokenUsage:
            step.prompt_tokens != null
              ? {
                  promptTokens: Number(step.prompt_tokens),
                  completionTokens: Number(step.completion_tokens ?? 0),
                  totalTokens: Number(step.total_tokens ?? 0),
                }
              : null,
          metadata: step.metadata,
          artifacts: [],
          startedAt: step.started_at,
          endedAt: step.ended_at,
        })),
      }));
    }
    return traces;
  } finally {
    await sql.end();
  }
}

function reviveStep(step: TraceStep): TraceStep {
  return {
    ...step,
    startedAt: new Date(step.startedAt as unknown as string),
    endedAt: new Date(step.endedAt as unknown as string),
  };
}

function reviveTrace(raw: Trace): Trace {
  return normalizeTraceForClickHouse({
    ...raw,
    startedAt: new Date(raw.startedAt as unknown as string),
    endedAt: raw.endedAt ? new Date(raw.endedAt as unknown as string) : null,
    steps: Array.isArray(raw.steps) ? raw.steps.map(reviveStep) : [],
  });
}

function loadTracesFromJson(): Trace[] {
  const tracesDir = join(getDataDir(), "traces");
  const itemsDir = join(tracesDir, "items");
  const traces = new Map<string, Trace>();

  const legacyPath = join(tracesDir, "traces.json");
  if (existsSync(legacyPath)) {
    try {
      const legacy = JSON.parse(readFileSync(legacyPath, "utf8")) as Trace[];
      for (const trace of legacy) {
        traces.set(trace.id, reviveTrace(trace));
      }
    } catch {
      // Ignore invalid legacy bundle.
    }
  }

  if (!existsSync(itemsDir)) {
    return Array.from(traces.values());
  }

  for (const name of readdirSync(itemsDir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const raw = JSON.parse(readFileSync(join(itemsDir, name), "utf8")) as Trace;
      traces.set(raw.id, reviveTrace(raw));
    } catch {
      // Skip unreadable trace files.
    }
  }

  return Array.from(traces.values());
}

function mergeTraces(...groups: Trace[][]): Trace[] {
  const byId = new Map<string, Trace>();
  for (const group of groups) {
    for (const trace of group) {
      byId.set(trace.id, trace);
    }
  }
  return Array.from(byId.values());
}

async function loadExistingTraceIds(client: ReturnType<typeof getClickHouseClient>) {
  if (!client) return new Set<string>();
  const rows = await client.query<{ TraceId: string }>({
    query: "SELECT DISTINCT TraceId FROM trace_summaries",
  });
  return new Set(rows.map((row) => row.TraceId));
}

async function main() {
  const client = getClickHouseClient();
  if (!client) {
    console.error("[migrate-traces-to-clickhouse] CLICKHOUSE_URL is not configured.");
    process.exit(1);
  }

  const postgresTraces = await loadTracesFromPostgres();
  const jsonTraces = loadTracesFromJson();
  const traces = mergeTraces(postgresTraces, jsonTraces);

  if (traces.length === 0) {
    console.log("[migrate-traces-to-clickhouse] No traces found to migrate.");
    return;
  }

  const existing = await loadExistingTraceIds(client);
  const pending = traces.filter((trace) => !existing.has(trace.id));
  console.log(
    `[migrate-traces-to-clickhouse] Migrating ${pending.length}/${traces.length} traces (${existing.size} already present).`,
  );

  for (let index = 0; index < pending.length; index += BATCH_SIZE) {
    const batch = pending.slice(index, index + BATCH_SIZE);
    const updatedAt = new Date();
    await client.insertJsonEachRow({
      table: "trace_summaries",
      rows: batch.map((trace) => traceToSummaryRow(trace, updatedAt)),
    });
    await client.insertJsonEachRow({
      table: "spans",
      rows: batch.flatMap((trace) => traceStepsToSpanRows(trace, updatedAt)),
    });
    console.log(
      `[migrate-traces-to-clickhouse] Inserted batch ${index / BATCH_SIZE + 1} (${batch.length} traces).`,
    );
  }

  console.log("[migrate-traces-to-clickhouse] Done.");
}

main().catch((error) => {
  console.error("[migrate-traces-to-clickhouse] Failed:", error);
  process.exit(1);
});
