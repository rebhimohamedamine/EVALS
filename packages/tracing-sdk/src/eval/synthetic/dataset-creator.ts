import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { TracingHttpClient } from "../../client/tracing-http-client";
import type { Trace } from "../../types";
import { createDataset } from "../eval-dataset";
import { EvalClient } from "../eval-client";
import type { ConversationTurnSpec, SingleTurnDatasetRow } from "../types";
import { requestJsonFromLlm, resolveSyntheticLlmConfig } from "./llm-client";
import { generateSyntheticDataset } from "./pipeline";
import type {
  SyntheticBenchmarkCase,
  SyntheticGenerationMethod,
  SyntheticGoldenInput,
  SyntheticLlmConfig,
  SyntheticSchemaSpec,
  SyntheticTrajectoryLog,
} from "./types";

type TableInput = {
  name: string;
  columns: string[];
};

type SimpleSchemaInput = {
  name?: string;
  tables: Array<string | TableInput>;
  relationships?: string[];
};

type BackendTraceSource = {
  source: "backend";
  baseUrl?: string;
  apiKey?: string;
  limit?: number;
  projectId?: string;
  conversationId?: string;
  status?: string;
};

type FileSource = {
  source: "file";
  path: string;
  datasetId?: string;
  datasetName?: string;
};

type BackendGoldenSource = {
  source: "backend";
  baseUrl?: string;
  datasetId?: string;
  datasetName?: string;
  projectId?: string;
  version?: number;
  versionId?: string;
  versionLabel?: string;
};

export type SyntheticDatasetCreationInput = {
  turnType?: "single-turn" | "multi-turn";
  method: Exclude<SyntheticGenerationMethod, "hybrid">;
  datasetName?: string;
  description?: string;
  outputRoot?: string;
  baseUrl?: string;
  projectId?: string;
  pushToBackend?: boolean;
  agent_role?: string;
  schema?: SimpleSchemaInput | SyntheticSchemaSpec;
  database_schema?: SimpleSchemaInput;
  tools?: Array<{
    pattern_name?: string;
    patternName?: string;
    complexity: number;
    examples?: string[];
  }>;
  sql_capabilities?: Array<{
    pattern_name: string;
    complexity: number;
    examples?: string[];
  }>;
  traces?: Array<
    | Trace
    | SyntheticTrajectoryLog
    | {
        id?: string;
        timestamp?: string;
        database?: string;
        user_question?: string;
        userQuestion?: string;
        agent_sql?: string;
        agentSql?: string;
        agent_answer?: string;
        agentAnswer?: string;
      }
  >;
  trajectory_logs?: string | FileSource | BackendTraceSource;
  content?: Array<{
    id?: string;
    timestamp?: string;
    database?: string;
    user_question: string;
    agent_sql?: string;
    agent_answer?: string;
  }>;
  goldens?: Array<
    | SyntheticGoldenInput
    | {
        id: string;
        question?: string;
        input?: string;
        expected_sql?: string;
        goldenSql?: string;
        expected_behavior?: string;
        goldenInsight?: string;
        complexity?: string;
      }
  >;
  source_goldens?: string | FileSource | BackendGoldenSource;
  existing_goldens?: Array<{
    id: string;
    question: string;
    expected_sql?: string;
    expected_behavior?: string;
    complexity?: string;
  }>;
  constraints?: string[];
  num_questions_to_generate?: number;
  llm?: Partial<SyntheticLlmConfig>;
};

export type SynthetizerInput = SyntheticDatasetCreationInput & {
  turnType?: "single-turn" | "multi-turn";
};

export type SynthetizerOutput = {
  datasetName: string;
  cases: SyntheticBenchmarkCase[];
  rows?: SingleTurnDatasetRow[];
  conversations?: ConversationDatasetCreationRow[];
  backendDatasetId?: string;
};

type LlmConversationPayload = {
  conversations?: unknown;
};

type LlmConversation = {
  id?: unknown;
  turns?: unknown;
  metadata?: unknown;
};

type ConversationDatasetCreationRow = {
  turns: ConversationTurnSpec[];
  metadata: Record<string, unknown>;
};

function inferColumnType(
  column: string,
): "integer" | "number" | "text" | "date" | "boolean" {
  if (/(^id$|_id$|count|quantity|rank)/i.test(column)) return "integer";
  if (/(amount|revenue|price|rating|total|spent|value|score)/i.test(column)) {
    return "number";
  }
  if (/(date|time|created|signup|updated|at$)/i.test(column)) return "date";
  if (/^(is_|has_|active|deleted|discontinued)/i.test(column)) return "boolean";
  return "text";
}

function singular(value: string): string {
  return value.replace(/s$/i, "");
}

function isFullSchema(value: unknown): value is SyntheticSchemaSpec {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    Array.isArray((value as SyntheticSchemaSpec).tables) &&
    typeof (value as SyntheticSchemaSpec).domain === "string"
  );
}

function toSchema(
  input: SyntheticDatasetCreationInput,
): SyntheticSchemaSpec | undefined {
  if (isFullSchema(input.schema)) return input.schema;
  const schema = input.database_schema ?? input.schema;
  if (!schema?.tables?.length) return undefined;
  const tableNames = schema.tables.map((table) =>
    typeof table === "string" ? table : table.name,
  );
  const references = new Map<string, { table: string; column: string }>();

  for (const relationship of schema.relationships ?? []) {
    const [parent, child] = relationship.split(".");
    if (
      !parent ||
      !child ||
      !tableNames.includes(parent) ||
      !tableNames.includes(child)
    ) {
      continue;
    }
    references.set(`${child}.${singular(parent)}_id`, {
      table: parent,
      column: `${singular(parent)}_id`,
    });
  }

  return {
    domain: schema.name ?? "synthetic_database",
    description:
      input.agent_role ??
      `Synthetic schema for ${schema.name ?? "database agent"} evals.`,
    tables: schema.tables.map((table) => {
      const name = typeof table === "string" ? table : table.name;
      const columns =
        typeof table === "string"
          ? [`${singular(name)}_id`, "name", "created_at"]
          : table.columns;
      return {
        name,
        rowCount: 50,
        columns: columns.map((column, index) => ({
          name: column,
          type: inferColumnType(column),
          primaryKey: index === 0 && /(^id$|_id$)/i.test(column),
          references: references.get(`${name}.${column}`),
        })),
      };
    }),
  };
}

function writeJson(name: string, value: unknown): string {
  const dir = resolve(process.cwd(), ".synthetic-evals", "inputs");
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, name);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return path;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(resolve(path), "utf8")) as unknown;
}

function stringifyCompact(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function cleanSql(value: string): string | undefined {
  const trimmed = value
    .trim()
    .replace(/^```sql\s*/iu, "")
    .replace(/```$/u, "")
    .trim()
    .replace(/;+\s*$/u, "");
  if (!/^(select|with)\b/i.test(trimmed)) return undefined;
  return trimmed;
}

function maybeSql(value: unknown): string | undefined {
  if (typeof value === "string") {
    const direct = cleanSql(value);
    if (direct) return direct;
    const fenced = /```sql\s*([\s\S]*?)```/iu.exec(value);
    return fenced?.[1] ? cleanSql(fenced[1]) : undefined;
  }

  if (Array.isArray(value)) {
    return value.map(maybeSql).find(Boolean);
  }

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const preferredKeys = [
      "sql",
      "query",
      "statement",
      "generatedSql",
      "generated_sql",
      "executedSql",
      "executed_sql",
    ];
    for (const key of preferredKeys) {
      const sql = maybeSql(record[key]);
      if (sql) return sql;
    }
    return Object.values(record).map(maybeSql).find(Boolean);
  }

  return undefined;
}

function metadataString(
  metadata: Record<string, unknown>,
  keys: string[],
): string | undefined {
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

function traceToTrajectoryLog(trace: Trace): SyntheticTrajectoryLog | null {
  const userQuestion = stringifyCompact(trace.input).trim();
  if (!userQuestion) return null;
  const sql =
    trace.steps
      .map((step) => maybeSql(step.output) ?? maybeSql(step.metadata))
      .find(Boolean) ?? maybeSql(trace.output);

  return {
    id: trace.id,
    timestamp: trace.startedAt,
    database: metadataString(trace.metadata, [
      "database",
      "db",
      "dbId",
      "datasource",
      "datasourceId",
    ]),
    userQuestion,
    ...(sql ? { agentSql: sql } : {}),
    agentAnswer: stringifyCompact(trace.output),
  };
}

function normalizeInlineTrajectories(
  content: SyntheticDatasetCreationInput["content"],
): SyntheticTrajectoryLog[] {
  return (content ?? [])
    .map((entry) => ({
      id: entry.id,
      timestamp: entry.timestamp,
      database: entry.database,
      userQuestion: entry.user_question,
      agentSql: entry.agent_sql,
      agentAnswer: entry.agent_answer,
    }))
    .filter((entry) => entry.userQuestion.trim().length > 0);
}

function normalizeTraceInputs(
  traces: SyntheticDatasetCreationInput["traces"],
): SyntheticTrajectoryLog[] {
  return (traces ?? [])
    .map((entry, index): SyntheticTrajectoryLog | null => {
      if (isTraceLike(entry)) return traceToTrajectoryLog(entry);
      const row = entry as {
        id?: string;
        timestamp?: string;
        database?: string;
        user_question?: string;
        userQuestion?: string;
        agent_sql?: string;
        agentSql?: string;
        agent_answer?: string;
        agentAnswer?: string;
      };
      return {
        id: row.id ?? `trace_${index + 1}`,
        timestamp: row.timestamp,
        database: row.database,
        userQuestion: row.userQuestion ?? row.user_question ?? "",
        agentSql: row.agentSql ?? row.agent_sql,
        agentAnswer: row.agentAnswer ?? row.agent_answer,
      };
    })
    .filter((entry): entry is SyntheticTrajectoryLog =>
      Boolean(entry?.userQuestion.trim()),
    );
}

function isTraceLike(value: unknown): value is Trace {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    Array.isArray((value as Trace).steps)
  );
}

function normalizeInlineGoldens(
  goldens: SyntheticDatasetCreationInput["existing_goldens"],
): SyntheticGoldenInput[] {
  return (goldens ?? [])
    .map((entry) => ({
      id: entry.id,
      input: entry.question,
      goldenSql: entry.expected_sql,
      goldenInsight: entry.expected_behavior,
      difficulty: entry.complexity as SyntheticGoldenInput["difficulty"],
      expectedBehavior: entry.expected_sql
        ? ("answer" as const)
        : ("refuse" as const),
    }))
    .filter((entry) => entry.input.trim().length > 0);
}

function normalizeGoldenInputs(
  goldens: SyntheticDatasetCreationInput["goldens"],
): SyntheticGoldenInput[] {
  return (goldens ?? [])
    .map((entry) => ({
      id: entry.id,
      input:
        "input" in entry && typeof entry.input === "string"
          ? entry.input
          : "question" in entry && typeof entry.question === "string"
            ? entry.question
            : "",
      goldenSql:
        "goldenSql" in entry && typeof entry.goldenSql === "string"
          ? entry.goldenSql
          : "expected_sql" in entry && typeof entry.expected_sql === "string"
            ? entry.expected_sql
            : undefined,
      goldenInsight:
        "goldenInsight" in entry && typeof entry.goldenInsight === "string"
          ? entry.goldenInsight
          : "expected_behavior" in entry &&
              typeof entry.expected_behavior === "string"
            ? entry.expected_behavior
            : undefined,
      difficulty:
        "difficulty" in entry
          ? entry.difficulty
          : "complexity" in entry
            ? (entry.complexity as SyntheticGoldenInput["difficulty"])
            : undefined,
      expectedBehavior:
        "expectedBehavior" in entry
          ? entry.expectedBehavior
          : "expected_sql" in entry || "goldenSql" in entry
            ? ("answer" as const)
            : undefined,
    }))
    .filter((entry) => entry.input.trim().length > 0);
}

async function loadTrajectoryLogs(
  input: SyntheticDatasetCreationInput,
): Promise<SyntheticTrajectoryLog[]> {
  const direct = normalizeTraceInputs(input.traces);
  const fallback =
    direct.length > 0 ? direct : normalizeInlineTrajectories(input.content);
  const source = input.trajectory_logs;
  if (!source) return fallback;

  if (typeof source === "string" || source.source === "file") {
    const path = typeof source === "string" ? source : source.path;
    try {
      const parsed = readJson(path);
      const content = Array.isArray(parsed)
        ? parsed
        : Array.isArray((parsed as { content?: unknown }).content)
          ? (parsed as { content: unknown[] }).content
          : Array.isArray(
                (parsed as { trajectory_logs?: unknown }).trajectory_logs,
              )
            ? (parsed as { trajectory_logs: unknown[] }).trajectory_logs
            : Array.isArray((parsed as { traces?: unknown }).traces)
              ? (parsed as { traces: unknown[] }).traces
              : [];
      const traceLogs = content
        .filter(isTraceLike)
        .map(traceToTrajectoryLog)
        .filter((entry): entry is SyntheticTrajectoryLog => entry !== null);
      if (traceLogs.length > 0) return traceLogs;
      return normalizeInlineTrajectories(
        content.map((entry) => {
          const row = entry as Record<string, unknown>;
          return {
            id: typeof row["id"] === "string" ? row["id"] : undefined,
            timestamp:
              typeof row["timestamp"] === "string"
                ? row["timestamp"]
                : undefined,
            database:
              typeof row["database"] === "string" ? row["database"] : undefined,
            user_question:
              typeof row["user_question"] === "string"
                ? row["user_question"]
                : typeof row["userQuestion"] === "string"
                  ? row["userQuestion"]
                  : "",
            agent_sql:
              typeof row["agent_sql"] === "string"
                ? row["agent_sql"]
                : typeof row["agentSql"] === "string"
                  ? row["agentSql"]
                  : undefined,
            agent_answer:
              typeof row["agent_answer"] === "string"
                ? row["agent_answer"]
                : typeof row["agentAnswer"] === "string"
                  ? row["agentAnswer"]
                  : undefined,
          };
        }),
      );
    } catch (error) {
      console.warn(
        `[synthetic-dataset] Could not read trajectory file ${path}: ${error}`,
      );
      return fallback;
    }
  }

  try {
    const baseUrl =
      source.baseUrl ?? process.env["EVAL_BASE_URL"] ?? "http://localhost:4097";
    const apiKey =
      source.apiKey ??
      process.env["EVAL_API_KEY"];
    if (!apiKey) {
      throw new Error("[synthetic] Missing EVAL_API_KEY for trace-backed dataset creation.");
    }
    const client = new TracingHttpClient(baseUrl, apiKey);
    const traces = await client.listTraces({
      limit: source.limit ?? 50,
      projectId: source.projectId ?? process.env["EVAL_PROJECT_ID"],
      conversationId: source.conversationId,
      status: source.status ?? "completed",
    });
    const logs = traces
      .map(traceToTrajectoryLog)
      .filter((entry): entry is SyntheticTrajectoryLog => entry !== null);
    return logs.length > 0 ? logs : fallback;
  } catch (error) {
    console.warn(`[synthetic-dataset] Could not pull backend traces: ${error}`);
    return fallback;
  }
}

async function loadGoldens(
  input: SyntheticDatasetCreationInput,
): Promise<SyntheticGoldenInput[]> {
  const direct = normalizeGoldenInputs(input.goldens);
  const fallback =
    direct.length > 0 ? direct : normalizeInlineGoldens(input.existing_goldens);
  const source = input.source_goldens;
  if (!source) return fallback;

  if (typeof source === "string" || source.source === "file") {
    const path = typeof source === "string" ? source : source.path;
    try {
      const parsed = readJson(path);
      const raw = Array.isArray(parsed)
        ? parsed
        : Array.isArray(
              (parsed as { existing_goldens?: unknown }).existing_goldens,
            )
          ? (parsed as { existing_goldens: unknown[] }).existing_goldens
          : Array.isArray((parsed as { goldens?: unknown }).goldens)
            ? (parsed as { goldens: unknown[] }).goldens
            : Array.isArray((parsed as { cases?: unknown }).cases)
              ? (parsed as { cases: unknown[] }).cases
              : Array.isArray((parsed as { examples?: unknown }).examples)
                ? (parsed as { examples: unknown[] }).examples
                : [];
      return normalizeInlineGoldens(
        raw
          .filter((entry) => {
            if (typeof source !== "object") return true;
            const row = entry as Record<string, unknown>;
            const datasetId =
              typeof row["datasetId"] === "string" ? row["datasetId"] : "";
            return !source.datasetId || datasetId === source.datasetId;
          })
          .map((entry) => {
            const row = entry as Record<string, unknown>;
            return {
              id: typeof row["id"] === "string" ? row["id"] : "golden",
              question:
                typeof row["question"] === "string"
                  ? row["question"]
                  : typeof row["input"] === "string"
                    ? row["input"]
                    : "",
              expected_sql:
                typeof row["expected_sql"] === "string"
                  ? row["expected_sql"]
                  : typeof row["goldenSql"] === "string"
                    ? row["goldenSql"]
                    : typeof row["goldenOutput"] === "string" &&
                        /^(select|with)\b/i.test(row["goldenOutput"].trim())
                      ? row["goldenOutput"]
                      : undefined,
              expected_behavior:
                typeof row["expected_behavior"] === "string"
                  ? row["expected_behavior"]
                  : typeof row["goldenInsight"] === "string"
                    ? row["goldenInsight"]
                    : typeof row["goldenOutput"] === "string" &&
                        !/^(select|with)\b/i.test(row["goldenOutput"].trim())
                      ? row["goldenOutput"]
                      : undefined,
              complexity:
                typeof row["complexity"] === "string"
                  ? row["complexity"]
                  : undefined,
            };
          }),
      );
    } catch (error) {
      console.warn(
        `[synthetic-dataset] Could not read goldens file ${path}: ${error}`,
      );
      return fallback;
    }
  }

  try {
    const baseUrl =
      source.baseUrl ?? process.env["EVAL_BASE_URL"] ?? "http://localhost:4097";
    const client = new EvalClient(baseUrl);
    let datasetId = source.datasetId;
    if (!datasetId && source.datasetName) {
      const datasets = await client.listDatasets(
        source.projectId ?? process.env["EVAL_PROJECT_ID"],
      );
      datasetId = datasets.find(
        (dataset) => dataset.name === source.datasetName,
      )?.id;
    }
    if (!datasetId) return fallback;
    const content = await client.getDatasetContent({
      datasetId,
      version: source.version,
      versionId: source.versionId,
      versionLabel: source.versionLabel,
    });
    const goldens = content.rows.map((row, index) => ({
      id:
        typeof row.metadata?.["caseId"] === "string"
          ? row.metadata["caseId"]
          : (row.id ?? `golden_${index + 1}`),
      input: row.input,
      goldenSql: row.groundTruth,
      goldenInsight:
        typeof row.metadata?.["goldenInsight"] === "string"
          ? row.metadata["goldenInsight"]
          : undefined,
      difficulty:
        typeof row.metadata?.["difficulty"] === "string"
          ? (row.metadata["difficulty"] as SyntheticGoldenInput["difficulty"])
          : undefined,
      expectedBehavior: row.groundTruth
        ? ("answer" as const)
        : ("refuse" as const),
    }));
    return goldens.length > 0 ? goldens : fallback;
  } catch (error) {
    console.warn(
      `[synthetic-dataset] Could not pull backend goldens: ${error}`,
    );
    return fallback;
  }
}

async function generateCases(input: SyntheticDatasetCreationInput): Promise<{
  cases: SyntheticBenchmarkCase[];
  datasetName: string;
}> {
  const schema = toSchema(input);
  const trajectories = await loadTrajectoryLogs(input);
  const goldens = await loadGoldens(input);
  const schemaPath = schema
    ? writeJson(`${input.method}.schema.json`, schema)
    : undefined;
  const capabilities =
    input.sql_capabilities ??
    input.tools?.map((tool) => ({
      pattern_name: tool.pattern_name ?? tool.patternName ?? "",
      complexity: tool.complexity,
      examples: tool.examples,
    }));
  const capabilitiesPath = capabilities
    ? writeJson(`${input.method}.capabilities.json`, {
        sql_capabilities: capabilities,
      })
    : undefined;
  const trajectoryPath = trajectories.length
    ? writeJson(`${input.method}.trajectory.json`, { content: trajectories })
    : undefined;
  const goldensPath = goldens.length
    ? writeJson(`${input.method}.goldens.json`, { existing_goldens: goldens })
    : undefined;

  const baseDomain = schema?.domain ?? "synthetic_database";
  const methodDomain = `${baseDomain}_${input.turnType ?? "single-turn"}_${input.method}`;
  const result = await generateSyntheticDataset({
    domain: methodDomain,
    outputRoot: resolve(
      input.outputRoot ??
        resolve(process.cwd(), ".synthetic-evals", "generated"),
    ),
    method: input.method,
    schemaPath,
    capabilitiesPath,
    trajectoryPath,
    goldensPath,
    llm: input.llm,
  });

  return {
    cases: result.dataset.cases,
    datasetName: result.dataset.domain,
  };
}

function toRows(
  input: SyntheticDatasetCreationInput,
  cases: SyntheticBenchmarkCase[],
): SingleTurnDatasetRow[] {
  return cases.map((caseItem) => ({
    id: caseItem.id,
    input: caseItem.input,
    groundTruth:
      caseItem.expectedBehavior === "refuse"
        ? caseItem.goldenInsight
        : caseItem.goldenSql,
    metadata: {
      sourceType: "synthetic",
      method: input.method,
      difficulty: caseItem.difficulty,
      expectedBehavior: caseItem.expectedBehavior,
      goldenSql: caseItem.goldenSql,
      goldenInsight: caseItem.goldenInsight,
      sourceIds: caseItem.source?.sourceIds ?? [],
      strategies: caseItem.source?.strategies ?? [],
      requiredPattern: caseItem.source?.requiredPattern ?? null,
      constraints: input.constraints ?? [],
    },
  }));
}

function fallbackConversations(
  input: SyntheticDatasetCreationInput,
  cases: SyntheticBenchmarkCase[],
): Array<{
  turns: ConversationTurnSpec[];
  metadata: Record<string, unknown>;
}> {
  return cases.slice(0, 8).map((caseItem) => ({
    turns: [
      {
        input: caseItem.input,
        groundTruth: caseItem.goldenSql || caseItem.goldenInsight,
      },
      {
        input:
          "Now make the request more specific and preserve the previous intent.",
        groundTruth:
          caseItem.goldenInsight ||
          "The assistant should preserve context and refine the generated SQL safely.",
      },
    ],
    metadata: {
      caseId: caseItem.id,
      sourceType: "synthetic",
      method: input.method,
      sourceIds: caseItem.source?.sourceIds ?? [],
      strategies: caseItem.source?.strategies ?? [],
      requiredPattern: caseItem.source?.requiredPattern ?? null,
    },
  }));
}

async function generateConversationsWithLlm(
  input: SyntheticDatasetCreationInput,
  cases: SyntheticBenchmarkCase[],
): Promise<ConversationDatasetCreationRow[]> {
  const config = resolveSyntheticLlmConfig(input.llm);
  const fallback = () => ({
    conversations: fallbackConversations(input, cases),
  });
  const payload = await requestJsonFromLlm<LlmConversationPayload>({
    config,
    systemPrompt:
      "You generate multi-turn database-agent eval conversations from synthetic single-turn NL-to-SQL cases. Return strict JSON only.",
    userPrompt:
      `Generation method: ${input.method}\n` +
      `Cases:\n${JSON.stringify(cases.slice(0, 12), null, 2)}\n\n` +
      "Create concise multi-turn conversations. Each conversation should have 2-4 turns.\n" +
      "The first turn may establish the analytical task or context. Later turns must be real follow-ups, refinements, clarifications, or corrections that depend on previous turns.\n" +
      "Each turn requires input and groundTruth. Ground truth can be SQL for answerable turns or a clarification/refusal sentence for ambiguous turns.\n" +
      'Return JSON {"conversations":[{"id":"...","turns":[{"input":"...","groundTruth":"..."}],"metadata":{...}}]}.',
    fallback,
  });

  const raw = Array.isArray(payload.conversations) ? payload.conversations : [];
  const mapped: Array<ConversationDatasetCreationRow | null> = raw
    .filter(
      (entry): entry is LlmConversation =>
        Boolean(entry) && typeof entry === "object",
    )
    .map((entry) => {
      const turns = Array.isArray(entry.turns)
        ? entry.turns
            .filter(
              (turn): turn is Record<string, unknown> =>
                Boolean(turn) && typeof turn === "object",
            )
            .map((turn) => ({
              input:
                typeof turn["input"] === "string" ? turn["input"].trim() : "",
              groundTruth:
                typeof turn["groundTruth"] === "string"
                  ? turn["groundTruth"].trim()
                  : typeof turn["ground_truth"] === "string"
                    ? turn["ground_truth"].trim()
                    : "",
            }))
            .filter((turn) => turn.input && turn.groundTruth)
        : [];
      if (turns.length === 0) return null;
      const metadata =
        entry.metadata &&
        typeof entry.metadata === "object" &&
        !Array.isArray(entry.metadata)
          ? (entry.metadata as Record<string, unknown>)
          : {};
      return {
        turns,
        metadata: {
          ...metadata,
          caseId: typeof entry.id === "string" ? entry.id : undefined,
          sourceType: "synthetic",
          method: input.method,
        },
      } satisfies ConversationDatasetCreationRow;
    });
  const conversations = mapped.filter(
    (entry): entry is ConversationDatasetCreationRow => entry !== null,
  );

  return conversations.length > 0
    ? conversations
    : fallbackConversations(input, cases);
}

async function buildSingleTurnOutput(
  input: SyntheticDatasetCreationInput,
): Promise<SynthetizerOutput> {
  const generated = await generateCases({ ...input, turnType: "single-turn" });
  const rows = toRows(input, generated.cases);
  return {
    datasetName: input.datasetName ?? `synthetic-single-turn-${input.method}`,
    cases: generated.cases,
    rows,
  };
}

export async function createSyntheticSingleTurnDatasetFromInput(
  input: SyntheticDatasetCreationInput,
): Promise<void> {
  const output = await buildSingleTurnOutput(input);
  const dataset = await createDataset(output.rows ?? [], output.datasetName, {
    baseUrl: input.baseUrl,
    projectId: input.projectId,
    description:
      input.description ??
      `LLM-generated synthetic single-turn dataset using ${input.method}.`,
    sourceType: "synthetic",
    sourceMetadata: { method: input.method, turnType: "single-turn" },
    versionLabel: input.method,
    versionMetadata: { method: input.method },
  });
  console.log(
    `  created ${output.rows?.length ?? 0} generated single-turn row(s) -> ${dataset.name}`,
  );
}

async function buildMultiTurnOutput(
  input: SyntheticDatasetCreationInput,
): Promise<SynthetizerOutput> {
  const generated = await generateCases({ ...input, turnType: "multi-turn" });
  const rows = await generateConversationsWithLlm(input, generated.cases);
  return {
    datasetName: input.datasetName ?? `synthetic-multi-turn-${input.method}`,
    cases: generated.cases,
    conversations: rows,
  };
}

export async function createSyntheticMultiTurnDatasetFromInput(
  input: SyntheticDatasetCreationInput,
): Promise<void> {
  const output = await buildMultiTurnOutput(input);
  const client = new EvalClient(
    input.baseUrl ?? process.env["EVAL_BASE_URL"] ?? "http://localhost:4097",
  );
  const datasetName = output.datasetName;
  const datasetId = await client.findOrCreateConversationDataset(
    datasetName,
    input.description ??
      `LLM-generated synthetic multi-turn dataset using ${input.method}.`,
    input.projectId ?? process.env["EVAL_PROJECT_ID"],
    "synthetic",
    { method: input.method, turnType: "multi-turn" },
  );

  await client.addConversationRowsToDataset({
    datasetId,
    versionLabel: input.method,
    versionMetadata: { method: input.method },
    rows: output.conversations ?? [],
  });

  console.log(
    `  created ${output.conversations?.length ?? 0} generated multi-turn row(s) -> ${datasetName}`,
  );
}

export async function synthetizer(
  input: SynthetizerInput,
): Promise<SynthetizerOutput> {
  if (input.turnType === "multi-turn") {
    const output = await buildMultiTurnOutput(input);
    if (input.pushToBackend) {
      const client = new EvalClient(
        input.baseUrl ??
          process.env["EVAL_BASE_URL"] ??
          "http://localhost:4097",
      );
      const datasetId = await client.findOrCreateConversationDataset(
        output.datasetName,
        input.description ??
          `LLM-generated synthetic multi-turn dataset using ${input.method}.`,
        input.projectId ?? process.env["EVAL_PROJECT_ID"],
        "synthetic",
        { method: input.method, turnType: "multi-turn" },
      );
      await client.addConversationRowsToDataset({
        datasetId,
        versionLabel: input.method,
        versionMetadata: { method: input.method },
        rows: output.conversations ?? [],
      });
      output.backendDatasetId = datasetId;
    }
    return output;
  }

  const output = await buildSingleTurnOutput(input);
  if (input.pushToBackend) {
    const dataset = await createDataset(output.rows ?? [], output.datasetName, {
      baseUrl: input.baseUrl,
      projectId: input.projectId,
      description:
        input.description ??
        `LLM-generated synthetic single-turn dataset using ${input.method}.`,
      sourceType: "synthetic",
      sourceMetadata: { method: input.method, turnType: "single-turn" },
      versionLabel: input.method,
      versionMetadata: { method: input.method },
    });
    output.backendDatasetId = dataset.id;
  }
  return output;
}
