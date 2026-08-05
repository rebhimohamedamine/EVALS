import postgres from "postgres";
import type {
  ConversationEvalRepository,
  ListConversationRunsFilter,
} from "../../domain/ports/conversation-eval-repository.port";
import type {
  ConversationEvalResult,
  ConversationEvalResultId,
  ConversationEvalRun,
  ConversationEvalRunId,
  ConversationMetricName,
  ConversationMetricResult,
  ConversationTurnResult,
} from "../../domain/conversation-eval";
import type {
  ConversationDatasetId,
} from "../../domain/conversation-eval";
import type {
  EvaluationMetricsConfig,
  EvaluationRunStatus,
  MetricCategory,
  MetricResult,
} from "../../domain/evaluation";
import { withDbRetry } from "./db-retry";
import {
  analyzeConversationTrajectory,
  type ConversationFailureMode,
  type ConversationToolCall,
} from "../../domain/conversation-trajectory";

type RunRow = {
  id: string;
  dataset_id: string;
  agent_version: string;
  per_turn_metrics: unknown;
  conversation_metrics: unknown;
  status: string;
  error_message: string | null;
  created_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
};

type ResultRow = {
  id: string;
  run_id: string;
  example_id: string;
  turns: unknown;
  conversation_metrics: unknown;
  overall_score: number;
  passed: boolean;
  error: string | null;
  created_at: Date;
};

function parsePerTurnMetricsConfig(raw: unknown): EvaluationMetricsConfig {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      sql: [],
      chart: [],
      tool: [],
      overall: [],
      span: [],
      trace: [],
      session: [],
    };
  }
  const r = raw as Record<string, unknown>;
  return {
    sql: Array.isArray(r["sql"]) ? (r["sql"] as EvaluationMetricsConfig["sql"]) : [],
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

function parseConversationMetricNames(
  raw: unknown,
): ReadonlyArray<ConversationMetricName> {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is ConversationMetricName => typeof x === "string");
}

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
  };
}

function parseConversationMetricResult(
  raw: unknown,
): ConversationMetricResult | null {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r["metric"] !== "string") return null;
  if (typeof r["score"] !== "number") return null;
  if (typeof r["passed"] !== "boolean") return null;
  return {
    metric: r["metric"],
    ...(typeof r["category"] === "string" ? { category: r["category"] } : {}),
    score: r["score"],
    passed: r["passed"],
    ...(typeof r["detail"] === "string" ? { detail: r["detail"] } : {}),
    ...(typeof r["level"] === "string" ? { level: r["level"] } : {}),
    ...(typeof r["component"] === "string" ? { component: r["component"] } : {}),
    ...(typeof r["kind"] === "string" ? { kind: r["kind"] } : {}),
    ...(
      ["string", "number", "boolean"].includes(typeof r["value"])
        ? { value: r["value"] as string | number | boolean }
        : {}
    ),
    ...(typeof r["unit"] === "string" ? { unit: r["unit"] } : {}),
    ...(
      r["labels"] && typeof r["labels"] === "object" && !Array.isArray(r["labels"])
        ? { labels: r["labels"] as Record<string, string> }
        : {}
    ),
  };
}

function parseTurnResults(raw: unknown): ReadonlyArray<ConversationTurnResult> {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): ConversationTurnResult | null => {
      if (item == null || typeof item !== "object" || Array.isArray(item)) {
        return null;
      }
      const r = item as Record<string, unknown>;
      if (typeof r["turnIndex"] !== "number") return null;
      if (typeof r["userMessage"] !== "string") return null;
      if (typeof r["agentResponse"] !== "string") return null;
      if (
        r["goldenResponse"] !== null &&
        typeof r["goldenResponse"] !== "string"
      ) {
        return null;
      }
      if (typeof r["turnScore"] !== "number") return null;
      if (typeof r["durationMs"] !== "number") return null;

      const turnMetrics = Array.isArray(r["turnMetrics"])
        ? (r["turnMetrics"] as unknown[])
            .map(parseMetricResult)
            .filter((x): x is MetricResult => x !== null)
        : [];
      const toolCalls = Array.isArray(r["toolCalls"])
        ? r["toolCalls"].filter(
            (item): item is ConversationToolCall =>
              item !== null &&
              typeof item === "object" &&
              !Array.isArray(item) &&
              typeof (item as Record<string, unknown>)["name"] === "string",
          )
        : undefined;
      const stateBefore =
        r["stateBefore"] &&
        typeof r["stateBefore"] === "object" &&
        !Array.isArray(r["stateBefore"])
          ? (r["stateBefore"] as Record<string, unknown>)
          : undefined;
      const stateAfter =
        r["stateAfter"] &&
        typeof r["stateAfter"] === "object" &&
        !Array.isArray(r["stateAfter"])
          ? (r["stateAfter"] as Record<string, unknown>)
          : undefined;
      const requiredStateKeys = Array.isArray(r["requiredStateKeys"])
        ? r["requiredStateKeys"].filter(
            (item): item is string => typeof item === "string",
          )
        : undefined;
      const failureModes = Array.isArray(r["failureModes"])
        ? r["failureModes"].filter(
            (item): item is ConversationFailureMode => typeof item === "string",
          )
        : undefined;

      return {
        turnIndex: r["turnIndex"],
        userMessage: r["userMessage"],
        agentResponse: r["agentResponse"],
        goldenResponse:
          typeof r["goldenResponse"] === "string" ? r["goldenResponse"] : null,
        turnMetrics,
        turnScore: r["turnScore"],
        durationMs: r["durationMs"],
        ...(toolCalls ? { toolCalls } : {}),
        ...(stateBefore ? { stateBefore } : {}),
        ...(stateAfter ? { stateAfter } : {}),
        ...(requiredStateKeys ? { requiredStateKeys } : {}),
        ...(typeof r["goalProgress"] === "number"
          ? { goalProgress: r["goalProgress"] }
          : {}),
        ...(failureModes ? { failureModes } : {}),
        ...(typeof r["error"] === "string" ? { error: r["error"] } : {}),
      };
    })
    .filter((x): x is ConversationTurnResult => x !== null);
}

function parseConversationMetricResults(
  raw: unknown,
): ReadonlyArray<ConversationMetricResult> {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(parseConversationMetricResult)
    .filter((x): x is ConversationMetricResult => x !== null);
}

function rowToRun(row: RunRow): ConversationEvalRun {
  return {
    id: row.id as ConversationEvalRunId,
    datasetId: row.dataset_id as ConversationDatasetId,
    agentVersion: row.agent_version,
    perTurnMetrics: parsePerTurnMetricsConfig(row.per_turn_metrics),
    conversationMetrics: parseConversationMetricNames(row.conversation_metrics),
    status: row.status as EvaluationRunStatus,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

function rowToResult(row: ResultRow): ConversationEvalResult {
  const turns = parseTurnResults(row.turns);
  return {
    id: row.id as ConversationEvalResultId,
    runId: row.run_id as ConversationEvalRunId,
    exampleId: row.example_id as import("../../domain/conversation-eval").ConversationExampleId,
    turns,
    conversationMetrics: parseConversationMetricResults(row.conversation_metrics),
    overallScore: row.overall_score,
    passed: row.passed,
    trajectory: analyzeConversationTrajectory(
      turns.map((turn) => ({
        turnIndex: turn.turnIndex,
        userMessage: turn.userMessage,
        assistantMessage: turn.agentResponse,
        toolCalls: turn.toolCalls,
        stateBefore: turn.stateBefore,
        stateAfter: turn.stateAfter,
        requiredStateKeys: turn.requiredStateKeys,
        goalProgress: turn.goalProgress,
        error: turn.error,
      })),
    ),
    ...(row.error != null ? { error: row.error } : {}),
    createdAt: row.created_at,
  };
}

export class PostgresConversationEvalRepository
  implements ConversationEvalRepository
{
  constructor(private readonly sql: postgres.Sql) {}

  async saveRun(run: ConversationEvalRun): Promise<void> {
    await withDbRetry("saving conversation eval run", async () => {
      await this.sql`
        INSERT INTO conversation_eval_runs (
          id, dataset_id, agent_version, per_turn_metrics, conversation_metrics,
          status, error_message, created_at, started_at, completed_at
        )
        VALUES (
          ${run.id},
          ${run.datasetId},
          ${run.agentVersion},
          ${this.sql.json(run.perTurnMetrics)},
          ${this.sql.json(run.conversationMetrics)},
          ${run.status},
          ${run.errorMessage ?? null},
          ${run.createdAt},
          ${run.startedAt ?? null},
          ${run.completedAt ?? null}
        )
      `;
    });
  }

  async updateRun(run: ConversationEvalRun): Promise<void> {
    await withDbRetry("updating conversation eval run", async () => {
      await this.sql`
        UPDATE conversation_eval_runs SET
          status = ${run.status},
          error_message = ${run.errorMessage ?? null},
          started_at = ${run.startedAt ?? null},
          completed_at = ${run.completedAt ?? null}
        WHERE id = ${run.id}
      `;
    });
  }

  async findRunById(id: ConversationEvalRunId): Promise<ConversationEvalRun | null> {
    return withDbRetry("loading conversation eval run", async () => {
      const rows = await this.sql<RunRow[]>`
        SELECT * FROM conversation_eval_runs WHERE id = ${id}
      `;
      return rows[0] ? rowToRun(rows[0]) : null;
    });
  }

  async listRuns(filter?: ListConversationRunsFilter): Promise<ConversationEvalRun[]> {
    return withDbRetry("listing conversation eval runs", async () => {
      const rows =
        filter?.datasetIds !== undefined
          ? await this.sql<RunRow[]>`
              SELECT * FROM conversation_eval_runs WHERE dataset_id = ANY(${filter.datasetIds}) ORDER BY created_at DESC
            `
          : filter?.datasetId
            ? await this.sql<RunRow[]>`
                SELECT * FROM conversation_eval_runs WHERE dataset_id = ${filter.datasetId} ORDER BY created_at DESC
              `
            : await this.sql<RunRow[]>`
                SELECT * FROM conversation_eval_runs ORDER BY created_at DESC
              `;
      return rows.map(rowToRun);
    });
  }

  async saveResult(result: ConversationEvalResult): Promise<void> {
    await withDbRetry("saving conversation eval result", async () => {
      await this.sql`
        INSERT INTO conversation_eval_results (
          id, run_id, example_id, turns, conversation_metrics, overall_score, passed, error, created_at
        )
        VALUES (
          ${result.id},
          ${result.runId},
          ${result.exampleId},
          ${this.sql.json(result.turns as unknown as postgres.JSONValue)},
          ${this.sql.json(result.conversationMetrics as unknown as postgres.JSONValue)},
          ${result.overallScore},
          ${result.passed},
          ${result.error ?? null},
          ${result.createdAt}
        )
      `;
    });
  }

  async listResults(runId: ConversationEvalRunId): Promise<ConversationEvalResult[]> {
    return withDbRetry("listing conversation eval results", async () => {
      const rows = await this.sql<ResultRow[]>`
        SELECT * FROM conversation_eval_results WHERE run_id = ${runId} ORDER BY created_at ASC
      `;
      return rows.map(rowToResult);
    });
  }

  async updateRunStatus(
    id: ConversationEvalRunId,
    status: EvaluationRunStatus,
    patch?: Partial<
      Pick<ConversationEvalRun, "errorMessage" | "startedAt" | "completedAt">
    >,
  ): Promise<void> {
    await withDbRetry("updating conversation eval run status", async () => {
      await this.sql`
        UPDATE conversation_eval_runs SET
          status = ${status},
          error_message = ${patch?.errorMessage ?? null},
          started_at = ${patch?.startedAt ?? null},
          completed_at = ${patch?.completedAt ?? null}
        WHERE id = ${id}
      `;
    });
  }
}
