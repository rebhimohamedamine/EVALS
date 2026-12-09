import postgres from "postgres";
import type {
  EvaluationRepository,
  ListRunsFilter,
} from "../../domain/ports/evaluation-repository.port";
import type {
  EvaluationRun,
  EvaluationRunId,
  EvaluationResult,
  EvaluationResultId,
  EvaluationRunStatus,
  EvaluationMetricsConfig,
  DatasetId,
  MetricResult,
  MetricCategory,
} from "../../domain/evaluation";
import { EMPTY_METRICS_CONFIG } from "../../domain/evaluation";
import { withDbRetry } from "./db-retry";

type RunRow = {
  id: string;
  dataset_id: string;
  agent_version: string;
  agent_url: string;
  metrics: unknown; // JSONB — parsed into EvaluationMetricsConfig
  status: string;
  error_message: string | null;
  created_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
  source_command: unknown;
};

type ResultRow = {
  id: string;
  run_id: string;
  example_id: string;
  agent_output: string;
  metrics: Array<{
    metric: string;
    category: string;
    score: number;
    passed: boolean;
    detail?: string;
    details?: Record<string, unknown>;
  }>;
  metadata: Record<string, unknown> | null;
  created_at: Date;
  updated_at: Date | null;
};

function parseMetricResult(raw: unknown): MetricResult | null {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r["metric"] !== "string") return null;
  if (typeof r["category"] !== "string") return null;
  if (typeof r["score"] !== "number") return null;
  if (typeof r["passed"] !== "boolean") return null;
  return {
    metric: r["metric"] as MetricResult["metric"],
    category: r["category"] as MetricCategory,
    score: r["score"],
    passed: r["passed"],
    ...(typeof r["detail"] === "string" ? { detail: r["detail"] } : {}),
    ...(typeof r["level"] === "string" ? { level: r["level"] as MetricResult["level"] } : {}),
    ...(typeof r["component"] === "string" ? { component: r["component"] as MetricResult["component"] } : {}),
    ...(typeof r["kind"] === "string" ? { kind: r["kind"] as MetricResult["kind"] } : {}),
    ...(
      ["string", "number", "boolean"].includes(typeof r["value"])
        ? { value: r["value"] as MetricResult["value"] }
        : {}
    ),
    ...(typeof r["unit"] === "string" ? { unit: r["unit"] as MetricResult["unit"] } : {}),
    ...(
      r["labels"] && typeof r["labels"] === "object" && !Array.isArray(r["labels"])
        ? { labels: r["labels"] as Record<string, string> }
        : {}
    ),
    ...(
      r["details"] && typeof r["details"] === "object" && !Array.isArray(r["details"])
        ? { details: r["details"] as MetricResult["details"] }
        : {}
    ),
  };
}

function parseMetricsConfig(raw: unknown): EvaluationMetricsConfig {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    return EMPTY_METRICS_CONFIG;
  }
  const r = raw as Record<string, unknown>;
  return {
    sql: Array.isArray(r["sql"])
      ? (r["sql"] as EvaluationMetricsConfig["sql"])
      : [],
    chart: Array.isArray(r["chart"])
      ? (r["chart"] as EvaluationMetricsConfig["chart"])
      : [],
    tool: Array.isArray(r["tool"])
      ? (r["tool"] as EvaluationMetricsConfig["tool"])
      : [],
    overall: Array.isArray(r["overall"])
      ? (r["overall"] as EvaluationMetricsConfig["overall"])
      : [],
    span: Array.isArray(r["span"])
      ? (r["span"] as EvaluationMetricsConfig["span"])
      : [],
    trace: Array.isArray(r["trace"])
      ? (r["trace"] as EvaluationMetricsConfig["trace"])
      : [],
    session: Array.isArray(r["session"])
      ? (r["session"] as EvaluationMetricsConfig["session"])
      : [],
  };
}

function parseSourceCommand(
  raw: unknown,
): EvaluationRun["sourceCommand"] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r["command"] !== "string" || !r["command"].trim()) return null;
  return {
    command: r["command"],
    ...(typeof r["workingDirectory"] === "string"
      ? { workingDirectory: r["workingDirectory"] }
      : {}),
    ...(typeof r["timeoutMs"] === "number" && Number.isFinite(r["timeoutMs"])
      ? { timeoutMs: r["timeoutMs"] }
      : {}),
  };
}

function rowToRun(row: RunRow): EvaluationRun {
  return {
    id: row.id as EvaluationRunId,
    datasetId: row.dataset_id as DatasetId,
    agentVersion: row.agent_version,
    agentUrl: row.agent_url,
    metrics: parseMetricsConfig(row.metrics),
    status: row.status as EvaluationRunStatus,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    sourceCommand: parseSourceCommand(row.source_command),
  };
}

function rowToResult(row: ResultRow): EvaluationResult {
  return {
    id: row.id as EvaluationResultId,
    runId: row.run_id as EvaluationRunId,
    exampleId:
      row.example_id as import("../../domain/evaluation").DatasetExampleId,
    agentOutput: row.agent_output,
    metrics: (Array.isArray(row.metrics) ? row.metrics : [])
      .map(parseMetricResult)
      .filter((m): m is MetricResult => m !== null),
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
    ...(row.updated_at ? { updatedAt: row.updated_at } : {}),
  };
}

export class PostgresEvaluationRepository implements EvaluationRepository {
  constructor(private readonly sql: postgres.Sql) {}

  async saveRun(run: EvaluationRun): Promise<void> {
    await withDbRetry("saving eval run", async () => {
      await this.sql`
        INSERT INTO eval_runs (id, dataset_id, agent_version, agent_url, metrics, status,
          error_message, created_at, started_at, completed_at, source_command)
        VALUES (${run.id}, ${run.datasetId}, ${run.agentVersion}, ${run.agentUrl},
          ${this.sql.json(run.metrics)}, ${run.status}, ${run.errorMessage ?? null},
          ${run.createdAt}, ${run.startedAt ?? null}, ${run.completedAt ?? null},
          ${run.sourceCommand ? this.sql.json(run.sourceCommand) : null})
      `;
    });
  }

  async updateRun(run: EvaluationRun): Promise<void> {
    await withDbRetry("updating eval run", async () => {
      await this.sql`
        UPDATE eval_runs SET
          status = ${run.status},
          error_message = ${run.errorMessage ?? null},
          started_at = ${run.startedAt ?? null},
          completed_at = ${run.completedAt ?? null}
        WHERE id = ${run.id}
      `;
    });
  }

  async findRunById(id: EvaluationRunId): Promise<EvaluationRun | null> {
    return withDbRetry("loading eval run", async () => {
      const rows = await this.sql<
        RunRow[]
      >`SELECT * FROM eval_runs WHERE id = ${id}`;
      return rows[0] ? rowToRun(rows[0]) : null;
    });
  }

  async listRuns(filter?: ListRunsFilter): Promise<EvaluationRun[]> {
    return withDbRetry("listing eval runs", async () => {
      const rows =
        filter?.datasetIds !== undefined
          ? await this.sql<
              RunRow[]
            >`SELECT * FROM eval_runs WHERE dataset_id = ANY(${filter.datasetIds}) ORDER BY created_at DESC`
          : filter?.datasetId
            ? await this.sql<
                RunRow[]
              >`SELECT * FROM eval_runs WHERE dataset_id = ${filter.datasetId} ORDER BY created_at DESC`
            : await this.sql<
                RunRow[]
              >`SELECT * FROM eval_runs ORDER BY created_at DESC`;
      return rows.map(rowToRun);
    });
  }

  // Upserts by (run_id, example_id) — see uq_eval_results_run_example — so
  // resubmitting a case's result (e.g. rerunning one previously failed case)
  // replaces the prior row instead of accumulating a duplicate.
  async saveResult(result: EvaluationResult): Promise<void> {
    // Mirrored into its own column alongside metadata.durationMs (the
    // source of truth) so project-wide listings can read latency without
    // detoasting the full metadata JSONB — see duration_ms's migration.
    const durationMs =
      typeof result.metadata?.["durationMs"] === "number"
        ? Math.round(result.metadata["durationMs"] as number)
        : null;
    await withDbRetry("saving eval result", async () => {
      await this.sql`
        INSERT INTO eval_results (id, run_id, example_id, agent_output, metrics, metadata, duration_ms, created_at, updated_at)
        VALUES (${result.id}, ${result.runId}, ${result.exampleId}, ${result.agentOutput},
          ${this.sql.json(result.metrics)}, ${this.sql.json((result.metadata ?? {}) as unknown as Parameters<typeof this.sql.json>[0])}, ${durationMs}, ${result.createdAt}, now())
        ON CONFLICT (run_id, example_id) DO UPDATE SET
          agent_output = EXCLUDED.agent_output,
          metrics = EXCLUDED.metrics,
          metadata = EXCLUDED.metadata,
          duration_ms = EXCLUDED.duration_ms,
          updated_at = now()
      `;
    });
  }

  async listResults(
    runId: EvaluationRunId,
    options?: {
      includeRawArtifacts?: boolean;
      resultIds?: readonly string[];
    },
  ): Promise<EvaluationResult[]> {
    return withDbRetry("listing eval results", async () => {
      const resultIds = options?.resultIds;
      const restrictIds = Array.isArray(resultIds) && resultIds.length > 0;
      // Empty resultIds means "caller asked for a page with nothing" — don't
      // fall through to the full-run scan.
      if (Array.isArray(resultIds) && resultIds.length === 0) {
        return [];
      }

      const rows =
        options?.includeRawArtifacts === false
          ? restrictIds
            ? await this.sql<ResultRow[]>`
                SELECT
                  id, run_id, example_id, agent_output, metrics,
                  metadata
                    #- '{artifacts,rawResponse}'
                    #- '{artifacts,toolCalls}'
                    #- '{connectorResponse,results}' AS metadata,
                  created_at, updated_at
                FROM eval_results
                WHERE run_id = ${runId}
                  AND id IN ${this.sql(resultIds!)}
                ORDER BY created_at ASC
              `
            : await this.sql<ResultRow[]>`
                SELECT
                  id, run_id, example_id, agent_output, metrics,
                  metadata
                    #- '{artifacts,rawResponse}'
                    #- '{artifacts,toolCalls}'
                    #- '{connectorResponse,results}' AS metadata,
                  created_at, updated_at
                FROM eval_results WHERE run_id = ${runId} ORDER BY created_at ASC
              `
          : restrictIds
            ? await this.sql<ResultRow[]>`
                SELECT * FROM eval_results
                WHERE run_id = ${runId}
                  AND id IN ${this.sql(resultIds!)}
                ORDER BY created_at ASC
              `
            : await this.sql<ResultRow[]>`
                SELECT * FROM eval_results WHERE run_id = ${runId} ORDER BY created_at ASC
              `;
      return rows.map(rowToResult);
    });
  }

  async listResultExampleIds(runId: EvaluationRunId): Promise<string[]> {
    return withDbRetry("listing eval result example ids", async () => {
      const rows = await this.sql<{ example_id: string }[]>`
        SELECT example_id FROM eval_results WHERE run_id = ${runId}
      `;
      return rows.map((row) => row.example_id);
    });
  }

  async updateRunStatus(
    id: EvaluationRunId,
    status: EvaluationRunStatus,
    patch?: Partial<
      Pick<EvaluationRun, "errorMessage" | "startedAt" | "completedAt">
    >,
  ): Promise<void> {
    await withDbRetry("updating eval run status", async () => {
      await this.sql`
        UPDATE eval_runs SET
          status = ${status},
          error_message = ${patch?.errorMessage ?? null},
          started_at = ${patch?.startedAt ?? null},
          completed_at = ${patch?.completedAt ?? null}
        WHERE id = ${id}
      `;
    });
  }
}
