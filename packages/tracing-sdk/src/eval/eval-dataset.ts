import { EvalClient } from "./eval-client";
import type {
  AddRowsToDatasetParams,
  CreateDatasetParams,
  CustomMetric,
  ConversationTurnSpec,
  ConversationCustomTurnMetric,
  ConversationCustomMetric,
  DatasetVersion,
  EvalDatasetRow,
  EvalContext,
  EvalHelpers,
  ExpectedToolCall,
  FreeformMetadata,
  GetDatasetContentParams,
  GetDatasetParams,
  EvalExampleRow,
  SingleTurnDatasetRow,
  ConversationDatasetRow,
  ConversationEvalExampleRow,
} from "./types";

const META_CONTEXT_KEY = "__v2_context";
const META_HELPERS_KEY = "__v2_helpers";
const META_EXPECTED_TOOLS_KEY = "__v2_expectedTools";
const DATASET_VERSION_ID_KEY = "__datasetVersionId";

function parseJson<T>(value: unknown): T | undefined {
  if (typeof value !== "string" || value.trim().length === 0) return undefined;
  try {
    return JSON.parse(value) as T;
  } catch {
    return undefined;
  }
}

function resolveGroundTruth(input: { groundTruth: string }): string {
  const value = input.groundTruth.trim();
  if (!value) {
    throw new Error("[EvalDataset] Missing groundTruth while pushing dataset");
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function assertNonEmptyString(
  value: unknown,
  path: string,
): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`[EvalDataset] ${path} must be a non-empty string`);
  }
}

function assertMetadata(value: unknown, path: string): void {
  if (value !== undefined && !isRecord(value)) {
    throw new Error(`[EvalDataset] ${path} must be an object when provided`);
  }
}

function validateConversationDatasetRow(
  row: ConversationGolden,
  index: number,
): void {
  assertMetadata(row.metadata, `rows[${index}].metadata`);

  if (!Array.isArray(row.turns) || row.turns.length === 0) {
    throw new Error(
      `[ConversationEvalDataset] rows[${index}].turns must be a non-empty array`,
    );
  }

  row.turns.forEach((turn, turnIndex) => {
    assertNonEmptyString(
      turn.input,
      `rows[${index}].turns[${turnIndex}].input`,
    );
    assertNonEmptyString(
      turn.groundTruth,
      `rows[${index}].turns[${turnIndex}].groundTruth`,
    );
    assertMetadata(
      turn.metadata,
      `rows[${index}].turns[${turnIndex}].metadata`,
    );
  });
}

// ─── Golden types ─────────────────────────────────────────────────────────────

/**
 * A single-turn evaluation golden.
 *
 * A golden is a precursor to a test case — it holds the input and expected
 * output, but not the agent function. The agent is injected at eval time.
 *
 * `customMetrics` are kept in memory only (functions can't be serialised to
 * the backend). They are reattached to goldens retrieved via `pull()` by
 * matching `id`.
 */
export type Golden = {
  /** Stable identifier — used for deduplication in the backend. */
  id: string;
  /** The input fed to the agent. */
  input: string;

  /** The reference / expected output scored against generated output. */
  groundTruth: string;

  context?: EvalContext;
  helpers?: EvalHelpers;
  expectedTools?: ExpectedToolCall[];

  metadata?: FreeformMetadata;

  /** Optional custom scoring functions evaluated client-side. */
  customMetrics?: CustomMetric[];
};

export type DatasetRow = Golden & {
  /** Optional known output imported with the dataset row. Agent run outputs remain in eval results. */
  output?: unknown;
};

/**
 * A multi-turn / conversation evaluation golden.
 *
 * Holds the conversation turns and expected responses, but not the agent.
 * Custom metrics are in-memory only, reattached via `id` on `pull()`.
 */
export type ConversationGolden = Omit<ConversationDatasetRow, "id"> & {
  /** Stable identifier — used for deduplication in the backend. */
  id: string;
  /** The ordered conversation turns. */
  turns: ConversationTurnSpec[];

  context?: EvalContext;
  helpers?: EvalHelpers;
  expectedTools?: ExpectedToolCall[];
  metadata?: FreeformMetadata;

  /** Optional per-turn scoring functions, evaluated client-side. */
  customTurnMetrics?: ConversationCustomTurnMetric[];
  /** Optional whole-conversation scoring functions, evaluated client-side. */
  customConversationMetrics?: ConversationCustomMetric[];
};

// ─── EvalDataset ─────────────────────────────────────────────────────────────

export type EvalDatasetOptions = {
  name: string;
  description?: string;
  rows?: DatasetRow[];
  /** @deprecated Use `rows`. Kept so existing suites continue to compile. */
  goldens?: DatasetRow[];
  sourceType?: "manual" | "synthetic" | "benchmark";
  sourceMetadata?: FreeformMetadata;
};

export type PushOptions = {
  baseUrl?: string;
  projectId?: string;
};

export type PullOptions = {
  /** If `true`, skip the network call and return the in-memory goldens. Default: false. */
  local?: boolean;
  baseUrl?: string;
};

/**
 * A typed, class-based single-turn evaluation dataset.
 *
 * Inspired by deepeval's `EvaluationDataset` — you define goldens once,
 * `push()` them to the qwery-eval backend, and `pull()` them at eval time
 * to get the freshest server-side state merged with your local `customMetrics`.
 *
 * @example
 * ```ts
 * // datasets/single-turn/sql-quality.dataset.ts
 * import { EvalDataset } from '@qwery/tracing-sdk/eval';
 *
 * export const sqlQualityDataset = new EvalDataset({
 *   name: 'sql-quality-evals',
 *   goldens: [
 *     {
 *       id: 'sql-count',
 *       input: 'How do I count all orders?',
 *       groundTruth: 'SELECT COUNT(*) FROM orders',
 *       customMetrics: [
 *         { name: 'has_select', fn: (out) => /SELECT/i.test(out) ? 1 : 0 },
 *       ],
 *     },
 *   ],
 * });
 *
 * // Self-register when run directly:
 * await sqlQualityDataset.push();
 * ```
 *
 * @example
 * ```ts
 * // suites/single-turn/sql-quality-eval-suite.ts
 * import { evalSuite } from '@qwery/tracing-sdk/eval';
 * import { sqlQualityDataset } from '../../datasets/single-turn/sql-quality.dataset';
 *
 * const goldens = await sqlQualityDataset.pull();
 *
 * await evalSuite('SQL Quality', {
 *   datasetName: sqlQualityDataset.name,
 *   metrics: { overall: ['string_similarity'] },
 *   cases: goldens.map(g => ({ ...g, agent: myAgent })),
 * });
 * ```
 */
export class EvalDataset {
  readonly _multiTurn = false as const;
  readonly name: string;
  readonly description: string;
  readonly rows: DatasetRow[];
  /** @deprecated Use `rows`. */
  readonly goldens: DatasetRow[];
  readonly sourceType: "manual" | "synthetic" | "benchmark";
  readonly sourceMetadata: FreeformMetadata;

  constructor({
    name,
    description = "",
    rows,
    goldens,
    sourceType = "manual",
    sourceMetadata = {},
  }: EvalDatasetOptions) {
    this.name = name;
    this.description = description;
    this.rows = rows ?? goldens ?? [];
    this.goldens = this.rows;
    this.sourceType = sourceType;
    this.sourceMetadata = sourceMetadata;
  }

  /**
   * Registers / syncs this dataset and its goldens to the qwery-eval backend.
   *
   * - Creates the dataset if it doesn't exist (idempotent by name).
   * - Uploads examples; the backend deduplicates by input so running push()
   *   multiple times won't create duplicates.
   */
  async push({ baseUrl, projectId }: PushOptions = {}): Promise<void> {
    const resolvedUrl =
      baseUrl ?? process.env["EVAL_BASE_URL"] ?? "http://localhost:4097";
    const resolvedProject = projectId ?? process.env["EVAL_PROJECT_ID"];
    const client = new EvalClient(resolvedUrl);

    const datasetId = await client.findOrCreateDataset(
      this.name,
      this.description,
      resolvedProject,
      this.sourceType,
      this.sourceMetadata,
    );

    await client.uploadExamples(
      datasetId,
      this.rows.map((g) => ({
        input: g.input,
        groundTruth: resolveGroundTruth(g),
        context: g.context,
        helpers: g.helpers,
        expectedTools: g.expectedTools,
        metadata: {
          caseId: g.id,
          ...(g.output !== undefined ? { __datasetRowOutput: g.output } : {}),
          ...(g.metadata ?? {}),
        },
      })),
    );

    console.log(
      `  ✓ Pushed ${this.rows.length} row(s) → "${this.name}" (${datasetId})`,
    );
  }

  /**
   * Pulls goldens from the qwery-eval backend and merges them with local
   * `customMetrics` (matched by `id`).
   *
   * - Any goldens added via the UI (unknown ids) are returned without customMetrics.
   * - Pass `{ local: true }` to skip the network call and use in-memory goldens.
   */
  async pull({ local = false, baseUrl }: PullOptions = {}): Promise<Golden[]> {
    if (local) return this.rows;

    const resolvedUrl =
      baseUrl ?? process.env["EVAL_BASE_URL"] ?? "http://localhost:4097";
    const client = new EvalClient(resolvedUrl);

    // Find dataset by name
    const datasets = await client.listDatasets();
    const found = datasets.find((d) => d.name === this.name);
    if (!found) {
      console.warn(
        `  ⚠  Dataset "${this.name}" not found on backend — using in-memory rows. Run push() first.`,
      );
      return this.rows;
    }

    const { examples } = await client.getDataset(found.id);

    // Build a local lookup for custom metrics by caseId
    const localById = new Map(this.rows.map((g) => [g.id, g]));

    return examples.map((ex: EvalExampleRow): Golden => {
      const rawCaseId = ex.metadata?.["caseId"];
      const caseId = typeof rawCaseId === "string" ? rawCaseId : ex.id;
      const local = localById.get(caseId);
      const persistedGroundTruth =
        ex.groundTruth ||
        (ex as EvalExampleRow & { goldenOutput?: string | null })
          .goldenOutput ||
        "";
      return {
        id: caseId,
        input: ex.input,
        groundTruth: persistedGroundTruth,
        context:
          ex.context ??
          parseJson<EvalContext>(
            (ex.metadata as Record<string, unknown>)?.[META_CONTEXT_KEY],
          ),
        helpers:
          ex.helpers ??
          parseJson<EvalHelpers>(
            (ex.metadata as Record<string, unknown>)?.[META_HELPERS_KEY],
          ),
        expectedTools:
          ex.expectedTools ??
          parseJson<ExpectedToolCall[]>(
            (ex.metadata as Record<string, unknown>)?.[META_EXPECTED_TOOLS_KEY],
          ),
        metadata: ex.metadata,
        ...(local?.customMetrics ? { customMetrics: local.customMetrics } : {}),
      };
    });
  }
}

function resolveEvalBaseUrl(baseUrl?: string): string {
  return baseUrl ?? process.env["EVAL_BASE_URL"] ?? "http://localhost:4097";
}

export async function createDataset(
  rows: SingleTurnDatasetRow[],
  name: string,
  options: Omit<CreateDatasetParams, "name" | "rows"> & {
    baseUrl?: string;
  } = {},
): Promise<EvalDatasetRow> {
  const client = new EvalClient(resolveEvalBaseUrl(options.baseUrl));
  const dataset = await client.createDataset({
    ...options,
    name,
    rows,
  });
  console.log(
    `Dataset "${dataset.name}" (${dataset.id}) was created with ${rows.length} row(s).`,
  );
  return dataset;
}

export async function getDataset(
  params: GetDatasetParams & { baseUrl?: string },
): Promise<EvalDatasetRow> {
  const client = new EvalClient(resolveEvalBaseUrl(params.baseUrl));
  return client.getDataset(params);
}

export async function getDatasetContent(
  params: GetDatasetContentParams & { baseUrl?: string },
): Promise<{
  dataset: EvalDatasetRow;
  version: DatasetVersion;
  rows: SingleTurnDatasetRow[];
}> {
  const client = new EvalClient(resolveEvalBaseUrl(params.baseUrl));
  return client.getDatasetContent(params);
}

export async function addRowsToDataset(
  params: AddRowsToDatasetParams & { baseUrl?: string },
): Promise<DatasetVersion> {
  const client = new EvalClient(resolveEvalBaseUrl(params.baseUrl));
  return client.addRowsToDataset(params);
}

export async function listDatasetVersions(params: {
  datasetId: string;
  baseUrl?: string;
}): Promise<DatasetVersion[]> {
  const client = new EvalClient(resolveEvalBaseUrl(params.baseUrl));
  return client.listDatasetVersions(params.datasetId);
}

export async function addConversationRowsToDataset(params: {
  datasetId: string;
  rows: Array<{
    turns: Array<{
      input: string;
      groundTruth: string;
      output?: unknown;
      metadata?: FreeformMetadata;
    }>;
    metadata?: FreeformMetadata;
  }>;
  versionLabel?: string;
  versionMetadata?: FreeformMetadata;
  baseUrl?: string;
}): Promise<DatasetVersion> {
  const client = new EvalClient(resolveEvalBaseUrl(params.baseUrl));
  return client.addConversationRowsToDataset(params);
}

export async function listConversationDatasetVersions(params: {
  datasetId: string;
  baseUrl?: string;
}): Promise<DatasetVersion[]> {
  const client = new EvalClient(resolveEvalBaseUrl(params.baseUrl));
  return client.listConversationDatasetVersions(params.datasetId);
}

// ─── ConversationEvalDataset ──────────────────────────────────────────────────

export type ConversationEvalDatasetOptions = {
  name: string;
  description?: string;
  rows?: ConversationGolden[];
  /** @deprecated Use `rows`. Kept so existing suites continue to compile. */
  goldens?: ConversationGolden[];
};

/**
 * A typed, class-based multi-turn / conversation evaluation dataset.
 *
 * Same API as `EvalDataset` but for conversation goldens backed by the
 * `/evaluation/conversations/datasets` endpoints.
 *
 * @example
 * ```ts
 * // datasets/multi-turn/context-retention.dataset.ts
 * import { ConversationEvalDataset } from '@qwery/tracing-sdk/eval';
 *
 * export const contextRetentionDataset = new ConversationEvalDataset({
 *   name: 'context-retention-evals',
 *   goldens: [
 *     {
 *       id: 'retain-table-name',
 *       turns: [
 *         { input: 'Use table sales_2025.', groundTruth: 'Understood.' },
 *         { input: 'Which table?', groundTruth: 'sales_2025' },
 *       ],
 *     },
 *   ],
 * });
 * ```
 */
export class ConversationEvalDataset {
  readonly _multiTurn = true as const;
  readonly name: string;
  readonly description: string;
  readonly rows: ConversationGolden[];
  /** @deprecated Use `rows`. */
  readonly goldens: ConversationGolden[];

  constructor({
    name,
    description = "",
    rows,
    goldens,
  }: ConversationEvalDatasetOptions) {
    this.name = name;
    this.description = description;
    this.rows = rows ?? goldens ?? [];
    this.rows.forEach(validateConversationDatasetRow);
    this.goldens = this.rows;
  }

  /** Registers this conversation dataset and its goldens to the qwery-eval backend. */
  async push({ baseUrl, projectId }: PushOptions = {}): Promise<void> {
    const resolvedUrl =
      baseUrl ?? process.env["EVAL_BASE_URL"] ?? "http://localhost:4097";
    const resolvedProject = projectId ?? process.env["EVAL_PROJECT_ID"];
    const client = new EvalClient(resolvedUrl);

    const datasetId = await client.findOrCreateConversationDataset(
      this.name,
      this.description,
      resolvedProject,
    );

    await client.addConversationRowsToDataset({
      datasetId,
      versionLabel: "manual",
      rows: this.rows.map((g) => ({
        turns: g.turns.map((t) => ({
          input: t.input,
          groundTruth: t.groundTruth,
          output: t.output ?? null,
          context: t.context,
          helpers: t.helpers,
          expectedTools: t.expectedTools,
          metadata: t.metadata,
        })),
        context: g.context,
        helpers: g.helpers,
        expectedTools: g.expectedTools,
        metadata: {
          caseId: g.id,
          ...(g.metadata ?? {}),
        },
      })),
    });

    console.log(
      `  ✓ Pushed ${this.rows.length} row(s) → "${this.name}" (${datasetId})`,
    );
  }

  /**
   * Pulls conversation goldens from the backend and reattaches local metric
   * functions (matched by caseId stored in example metadata).
   */
  async pull({ local = false, baseUrl }: PullOptions = {}): Promise<
    ConversationGolden[]
  > {
    if (local) return this.rows;

    const resolvedUrl =
      baseUrl ?? process.env["EVAL_BASE_URL"] ?? "http://localhost:4097";
    const client = new EvalClient(resolvedUrl);

    const datasets = await client.listConversationDatasets();
    const found = datasets.find((d) => d.name === this.name);
    if (!found) {
      console.warn(
        `  ⚠  Conversation dataset "${this.name}" not found on backend — using in-memory goldens. Run push() first.`,
      );
      return this.rows;
    }

    const { examples } = await client.getConversationDataset(found.id);

    const localById = new Map(this.rows.map((g) => [g.id, g]));

    return examples.map(
      (ex: ConversationEvalExampleRow): ConversationGolden => {
        const rawCaseId = ex.metadata?.["caseId"];
        const caseId = typeof rawCaseId === "string" ? rawCaseId : ex.id;
        const local = localById.get(caseId);
        return {
          id: caseId,
          versionId:
            ex.versionId ??
            (typeof ex.metadata?.[DATASET_VERSION_ID_KEY] === "string"
              ? ex.metadata[DATASET_VERSION_ID_KEY]
              : undefined),
          turns: ex.turns.map((t) => {
            const turn = t as typeof t & {
              userMessage?: string;
              goldenResponse?: string | null;
            };
            return {
              input: turn.userMessage ?? turn.input ?? "",
              groundTruth: turn.goldenResponse ?? turn.groundTruth ?? "",
              output: turn.output,
              context: turn.context,
              helpers: turn.helpers,
              expectedTools: turn.expectedTools,
              metadata: turn.metadata,
            };
          }),
          ...(ex.context ? { context: ex.context } : {}),
          ...(ex.helpers ? { helpers: ex.helpers } : {}),
          ...(ex.expectedTools ? { expectedTools: ex.expectedTools } : {}),
          metadata: ex.metadata,
          ...(local?.customTurnMetrics
            ? { customTurnMetrics: local.customTurnMetrics }
            : {}),
          ...(local?.customConversationMetrics
            ? { customConversationMetrics: local.customConversationMetrics }
            : {}),
        };
      },
    );
  }
}
