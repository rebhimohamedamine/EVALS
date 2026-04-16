import { writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { getDataDir, writeCollection } from "../infrastructure/persistence/json-file-store";

type SqlJson = Record<string, unknown> | unknown[] | null;

type TraceRow = {
  id: string;
  conversation_id: string | null;
  project_id: string | null;
  agent_version: string;
  model_name: string;
  input: unknown;
  output: unknown;
  status: string;
  error: string | null;
  total_latency_ms: number | string;
  total_prompt_tokens: number | string;
  total_completion_tokens: number | string;
  total_tokens: number | string;
  metadata: SqlJson;
  api_key: string;
  started_at: Date | string;
  ended_at: Date | string | null;
};

type StepRow = {
  id: string;
  trace_id: string;
  sequence: number | string;
  type: string;
  name: string;
  input: unknown;
  output: unknown;
  error: string | null;
  latency_ms: number | string;
  prompt_tokens: number | string | null;
  completion_tokens: number | string | null;
  total_tokens: number | string | null;
  metadata: SqlJson;
  artifacts: unknown;
  started_at: Date | string;
  ended_at: Date | string;
};

type DatasetRow = {
  id: string;
  project_id?: string | null;
  name: string;
  description: string;
  created_at: Date | string;
  updated_at: Date | string;
};

type ExampleRow = {
  id: string;
  dataset_id: string;
  input: string;
  context: string | null;
  golden_output: string;
  metadata: SqlJson;
  created_at: Date | string;
};

type EvalRunRow = {
  id: string;
  dataset_id: string;
  agent_version: string;
  agent_url: string;
  metrics: SqlJson;
  status: string;
  error_message: string | null;
  created_at: Date | string;
  started_at: Date | string | null;
  completed_at: Date | string | null;
};

type EvalResultRow = {
  id: string;
  run_id: string;
  example_id: string;
  agent_output: string;
  metrics: SqlJson;
  created_at: Date | string;
};

type ConversationExampleRow = {
  id: string;
  dataset_id: string;
  turns: SqlJson;
  metadata: SqlJson;
  created_at: Date | string;
};

type ConversationEvalRunRow = {
  id: string;
  dataset_id: string;
  agent_version: string;
  per_turn_metrics: SqlJson;
  conversation_metrics: SqlJson;
  status: string;
  error_message: string | null;
  created_at: Date | string;
  started_at: Date | string | null;
  completed_at: Date | string | null;
};

type ConversationEvalResultRow = {
  id: string;
  run_id: string;
  example_id: string;
  turns: SqlJson;
  conversation_metrics: SqlJson;
  overall_score: number;
  passed: boolean;
  error: string | null;
  created_at: Date | string;
};

function toIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function toNumber(value: number | string | null | undefined): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim()) return Number(value);
  return 0;
}

function asObject(value: SqlJson): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...value }
    : {};
}

function asStringRecord(value: SqlJson): Record<string, string> {
  const out: Record<string, string> = {};
  const obj = asObject(value);
  for (const [key, raw] of Object.entries(obj)) {
    if (typeof raw === "string") out[key] = raw;
  }
  return out;
}

function asArray<T>(value: SqlJson): T[] {
  return Array.isArray(value) ? [...value] as T[] : [];
}

async function ensureDir(dir: string): Promise<void> {
  if (!existsSync(dir)) {
    await mkdir(dir, { recursive: true });
  }
}

async function writeBackupFile(filename: string, value: unknown): Promise<void> {
  const dir = getDataDir();
  await ensureDir(dir);
  await writeFile(join(dir, filename), JSON.stringify(value, null, 2), "utf8");
}

async function tableExists(sql: postgres.Sql, tableName: string): Promise<boolean> {
  const rows = await sql<{ exists: boolean }[]>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ${tableName}
    ) AS exists
  `;
  return Boolean(rows[0]?.exists);
}

async function columnExists(
  sql: postgres.Sql,
  tableName: string,
  columnName: string,
): Promise<boolean> {
  const rows = await sql<{ exists: boolean }[]>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = ${tableName}
        AND column_name = ${columnName}
    ) AS exists
  `;
  return Boolean(rows[0]?.exists);
}

async function main(): Promise<void> {
  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) {
    throw new Error(
      "[export-postgres-to-local] DATABASE_URL is required to export Postgres data.",
    );
  }

  const sql = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    connect_timeout: 15,
    idle_timeout: 5,
  });

  try {
    const hasTraceTable = await tableExists(sql, "traces");
    const hasTraceStepsTable = await tableExists(sql, "trace_steps");
    const hasEvalDatasetsTable = await tableExists(sql, "eval_datasets");
    const hasEvalExamplesTable = await tableExists(sql, "eval_dataset_examples");
    const hasEvalRunsTable = await tableExists(sql, "eval_runs");
    const hasEvalResultsTable = await tableExists(sql, "eval_results");
    const hasConversationDatasetsTable = await tableExists(
      sql,
      "conversation_datasets",
    );
    const hasConversationExamplesTable = await tableExists(
      sql,
      "conversation_examples",
    );
    const hasConversationRunsTable = await tableExists(
      sql,
      "conversation_eval_runs",
    );
    const hasConversationResultsTable = await tableExists(
      sql,
      "conversation_eval_results",
    );
    const hasProjectsTable = await tableExists(sql, "eval_projects");
    const hasInteractionsTable = await tableExists(sql, "interactions");
    const hasInteractionEvalsTable = await tableExists(sql, "interaction_evals");

    const traceHasConversationId = hasTraceTable
      ? await columnExists(sql, "traces", "conversation_id")
      : false;
    const traceHasProjectId = hasTraceTable
      ? await columnExists(sql, "traces", "project_id")
      : false;
    const datasetHasProjectId = hasEvalDatasetsTable
      ? await columnExists(sql, "eval_datasets", "project_id")
      : false;
    const conversationDatasetHasProjectId = hasConversationDatasetsTable
      ? await columnExists(sql, "conversation_datasets", "project_id")
      : false;

    const traces = hasTraceTable
      ? await sql<TraceRow[]>`
          SELECT
            id,
            ${traceHasConversationId ? sql`conversation_id` : sql`NULL::text AS conversation_id`},
            ${traceHasProjectId ? sql`project_id` : sql`NULL::text AS project_id`},
            agent_version,
            model_name,
            input,
            output,
            status,
            error,
            total_latency_ms,
            total_prompt_tokens,
            total_completion_tokens,
            total_tokens,
            metadata,
            api_key,
            started_at,
            ended_at
          FROM traces
          ORDER BY started_at ASC
        `
      : [];

    const steps = hasTraceStepsTable
      ? await sql<StepRow[]>`
          SELECT
            id,
            trace_id,
            sequence,
            type,
            name,
            input,
            output,
            error,
            latency_ms,
            prompt_tokens,
            completion_tokens,
            total_tokens,
            metadata,
            artifacts,
            started_at,
            ended_at
          FROM trace_steps
          ORDER BY trace_id ASC, sequence ASC
        `
      : [];

    const stepsByTrace = new Map<string, unknown[]>();
    for (const step of steps) {
      const current = stepsByTrace.get(step.trace_id) ?? [];
      current.push({
        id: step.id,
        traceId: step.trace_id,
        sequence: toNumber(step.sequence),
        type: step.type,
        name: step.name,
        input: step.input,
        output: step.output,
        error: step.error,
        latencyMs: toNumber(step.latency_ms),
        tokenUsage:
          step.prompt_tokens != null
            ? {
                promptTokens: toNumber(step.prompt_tokens),
                completionTokens: toNumber(step.completion_tokens),
                totalTokens: toNumber(step.total_tokens),
              }
            : null,
        metadata: asObject(step.metadata),
        artifacts: Array.isArray(step.artifacts) ? step.artifacts : [],
        startedAt: toIso(step.started_at),
        endedAt: toIso(step.ended_at),
      });
      stepsByTrace.set(step.trace_id, current);
    }

    const localTraces = traces.map((trace) => ({
      id: trace.id,
      conversationId:
        (traceHasConversationId ? trace.conversation_id : null) ??
        trace.id,
      projectId:
        (traceHasProjectId ? trace.project_id : null) ??
        (traceHasConversationId ? trace.conversation_id : null) ??
        trace.id,
      agentVersion: trace.agent_version,
      modelName: trace.model_name,
      input: trace.input,
      output: trace.output,
      steps: stepsByTrace.get(trace.id) ?? [],
      status: trace.status,
      error: trace.error,
      totalLatencyMs: toNumber(trace.total_latency_ms),
      totalTokenUsage: {
        promptTokens: toNumber(trace.total_prompt_tokens),
        completionTokens: toNumber(trace.total_completion_tokens),
        totalTokens: toNumber(trace.total_tokens),
      },
      metadata: asObject(trace.metadata),
      apiKey: trace.api_key,
      startedAt: toIso(trace.started_at),
      endedAt: toIso(trace.ended_at),
    }));

    const datasets = hasEvalDatasetsTable
      ? await sql<DatasetRow[]>`
          SELECT
            id,
            ${datasetHasProjectId ? sql`project_id` : sql`NULL::text AS project_id`},
            name,
            description,
            created_at,
            updated_at
          FROM eval_datasets
          ORDER BY created_at ASC
        `
      : [];

    const datasetExamples = hasEvalExamplesTable
      ? await sql<ExampleRow[]>`
          SELECT id, dataset_id, input, context, golden_output, metadata, created_at
          FROM eval_dataset_examples
          ORDER BY created_at ASC
        `
      : [];

    const evalRuns = hasEvalRunsTable
      ? await sql<EvalRunRow[]>`
          SELECT
            id,
            dataset_id,
            agent_version,
            agent_url,
            metrics,
            status,
            error_message,
            created_at,
            started_at,
            completed_at
          FROM eval_runs
          ORDER BY created_at ASC
        `
      : [];

    const evalResults = hasEvalResultsTable
      ? await sql<EvalResultRow[]>`
          SELECT id, run_id, example_id, agent_output, metrics, created_at
          FROM eval_results
          ORDER BY created_at ASC
        `
      : [];

    const conversationDatasets = hasConversationDatasetsTable
      ? await sql<DatasetRow[]>`
          SELECT
            id,
            ${conversationDatasetHasProjectId ? sql`project_id` : sql`NULL::text AS project_id`},
            name,
            description,
            created_at,
            updated_at
          FROM conversation_datasets
          ORDER BY created_at ASC
        `
      : [];

    const conversationExamples = hasConversationExamplesTable
      ? await sql<ConversationExampleRow[]>`
          SELECT id, dataset_id, turns, metadata, created_at
          FROM conversation_examples
          ORDER BY created_at ASC
        `
      : [];

    const conversationEvalRuns = hasConversationRunsTable
      ? await sql<ConversationEvalRunRow[]>`
          SELECT
            id,
            dataset_id,
            agent_version,
            per_turn_metrics,
            conversation_metrics,
            status,
            error_message,
            created_at,
            started_at,
            completed_at
          FROM conversation_eval_runs
          ORDER BY created_at ASC
        `
      : [];

    const conversationEvalResults = hasConversationResultsTable
      ? await sql<ConversationEvalResultRow[]>`
          SELECT
            id,
            run_id,
            example_id,
            turns,
            conversation_metrics,
            overall_score,
            passed,
            error,
            created_at
          FROM conversation_eval_results
          ORDER BY created_at ASC
        `
      : [];

    await writeCollection(
      "traces.json",
      localTraces,
    );
    await writeCollection(
      "datasets.json",
      datasets.map((row) => ({
        id: row.id,
        projectId: datasetHasProjectId ? row.project_id?.trim() || "default" : "default",
        name: row.name,
        description: row.description,
        createdAt: toIso(row.created_at),
        updatedAt: toIso(row.updated_at),
      })),
    );
    await writeCollection(
      "examples.json",
      datasetExamples.map((row) => ({
        id: row.id,
        datasetId: row.dataset_id,
        input: row.input,
        context: row.context,
        goldenOutput: row.golden_output,
        metadata: asStringRecord(row.metadata),
        createdAt: toIso(row.created_at),
      })),
    );
    await writeCollection(
      "evaluation-runs.json",
      evalRuns.map((row) => ({
        id: row.id,
        datasetId: row.dataset_id,
        agentVersion: row.agent_version,
        agentUrl: row.agent_url,
        metrics: asObject(row.metrics),
        status: row.status,
        errorMessage: row.error_message,
        createdAt: toIso(row.created_at),
        startedAt: toIso(row.started_at),
        completedAt: toIso(row.completed_at),
      })),
    );
    await writeCollection(
      "evaluation-results.json",
      evalResults.map((row) => ({
        id: row.id,
        runId: row.run_id,
        exampleId: row.example_id,
        agentOutput: row.agent_output,
        metrics: asArray(row.metrics),
        createdAt: toIso(row.created_at),
      })),
    );
    await writeCollection(
      "conversation-datasets.json",
      conversationDatasets.map((row) => ({
        id: row.id,
        projectId: conversationDatasetHasProjectId
          ? row.project_id?.trim() || "default"
          : "default",
        name: row.name,
        description: row.description,
        createdAt: toIso(row.created_at),
        updatedAt: toIso(row.updated_at),
      })),
    );
    await writeCollection(
      "conversation-examples.json",
      conversationExamples.map((row) => ({
        id: row.id,
        datasetId: row.dataset_id,
        turns: asArray(row.turns),
        metadata: asStringRecord(row.metadata),
        createdAt: toIso(row.created_at),
      })),
    );
    await writeCollection(
      "conversation-eval-runs.json",
      conversationEvalRuns.map((row) => ({
        id: row.id,
        datasetId: row.dataset_id,
        agentVersion: row.agent_version,
        perTurnMetrics: asObject(row.per_turn_metrics),
        conversationMetrics: asArray(row.conversation_metrics),
        status: row.status,
        errorMessage: row.error_message,
        createdAt: toIso(row.created_at),
        startedAt: toIso(row.started_at),
        completedAt: toIso(row.completed_at),
      })),
    );
    await writeCollection(
      "conversation-eval-results.json",
      conversationEvalResults.map((row) => ({
        id: row.id,
        runId: row.run_id,
        exampleId: row.example_id,
        turns: asArray(row.turns),
        conversationMetrics: asArray(row.conversation_metrics),
        overallScore: row.overall_score,
        passed: row.passed,
        error: row.error ?? undefined,
        createdAt: toIso(row.created_at),
      })),
    );

    if (hasProjectsTable) {
      const evalProjects = await sql`
        SELECT *
        FROM eval_projects
        ORDER BY updated_at DESC, created_at DESC
      `;
      await writeBackupFile("postgres-backup-eval-projects.json", evalProjects);
    }

    if (hasInteractionsTable) {
      const interactions = await sql`
        SELECT *
        FROM interactions
        ORDER BY created_at ASC
      `;
      await writeBackupFile("postgres-backup-interactions.json", interactions);
    }

    if (hasInteractionEvalsTable) {
      const interactionEvals = await sql`
        SELECT *
        FROM interaction_evals
        ORDER BY created_at ASC
      `;
      await writeBackupFile(
        "postgres-backup-interaction-evals.json",
        interactionEvals,
      );
    }

    console.log("[export-postgres-to-local] Export complete");
    console.log(`  DATA_DIR: ${getDataDir()}`);
    console.log(`  traces: ${localTraces.length}`);
    console.log(`  datasets: ${datasets.length}`);
    console.log(`  examples: ${datasetExamples.length}`);
    console.log(`  evaluation runs: ${evalRuns.length}`);
    console.log(`  evaluation results: ${evalResults.length}`);
    console.log(`  conversation datasets: ${conversationDatasets.length}`);
    console.log(`  conversation examples: ${conversationExamples.length}`);
    console.log(`  conversation eval runs: ${conversationEvalRuns.length}`);
    console.log(`  conversation eval results: ${conversationEvalResults.length}`);
    console.log(`  eval_projects backup: ${hasProjectsTable ? "written" : "skipped"}`);
    console.log(`  interactions backup: ${hasInteractionsTable ? "written" : "skipped"}`);
    console.log(
      `  interaction_evals backup: ${hasInteractionEvalsTable ? "written" : "skipped"}`,
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

await main();
