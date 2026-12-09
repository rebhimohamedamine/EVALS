import type {
  BenchmarkRunMeta,
  BuiltInMetricsConfig,
  AddRowsToDatasetParams,
  CreateDatasetParams,
  DatasetVersion,
  EvalContext,
  DatasetSourceType,
  EvalHelpers,
  ExpectedToolCall,
  FreeformMetadata,
  GetDatasetContentParams,
  GetDatasetParams,
  ConversationEvalDatasetRow,
  ConversationEvalExampleRow,
  ConversationEvalRunRow,
  ConversationInlineExecuteResponse,
  ConversationInlineOutput,
  ConversationMetricName,
  ConversationVersionComparisonResult,
  EvalDatasetRow,
  EvalConnector,
  EvalExampleRow,
  EvalResultRow,
  EvalRunRow,
  InlineExecuteResponse,
  InlineOutput,
  SessionMetricName,
  SingleTurnDatasetRow,
} from "./types";

function resolveGroundTruth(input: { groundTruth: string }): string {
  const value = input.groundTruth.trim();
  if (!value) {
    throw new Error("[EvalClient] Missing groundTruth for dataset example");
  }
  return value;
}

const DATASET_VERSION_KEY = "__datasetVersion";
const DATASET_VERSION_ID_KEY = "__datasetVersionId";
const DATASET_VERSION_LABEL_KEY = "__datasetVersionLabel";
const DATASET_ROW_OUTPUT_KEY = "__datasetRowOutput";

function asMetadata(value: unknown): FreeformMetadata {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as FreeformMetadata)
    : {};
}

function toVersionNumber(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function readRowVersion(row: {
  versionId?: string | null;
  metadata?: FreeformMetadata;
}): number {
  if (typeof row.versionId === "string" && row.versionId.length > 0) {
    const suffix = row.versionId.match(/:v(\d+)$/)?.[1];
    const parsedSuffix = suffix ? Number.parseInt(suffix, 10) : undefined;
    if (parsedSuffix && Number.isFinite(parsedSuffix) && parsedSuffix > 0) {
      return parsedSuffix;
    }
  }
  return toVersionNumber(row.metadata?.[DATASET_VERSION_KEY]) ?? 1;
}

function readRowVersionId(row: {
  datasetId: string;
  versionId?: string | null;
  metadata?: FreeformMetadata;
}): string {
  if (typeof row.versionId === "string" && row.versionId.length > 0) {
    return row.versionId;
  }
  const value = row.metadata?.[DATASET_VERSION_ID_KEY];
  return typeof value === "string" && value.length > 0
    ? value
    : `${row.datasetId}:v${readRowVersion(row)}`;
}

function readRowVersionLabel(row: {
  metadata?: FreeformMetadata;
}): string | undefined {
  const value = row.metadata?.[DATASET_VERSION_LABEL_KEY];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function toSingleTurnDatasetRow(row: EvalExampleRow): SingleTurnDatasetRow {
  const metadata = asMetadata(row.metadata);
  return {
    id: row.id,
    datasetId: row.datasetId,
    versionId: readRowVersionId(row),
    input: row.input,
    output: row.output ?? metadata[DATASET_ROW_OUTPUT_KEY],
    groundTruth: row.groundTruth ?? row.goldenOutput,
    metadata,
    createdAt: row.createdAt,
  };
}

function makeVersion(params: {
  datasetId: string;
  version: number;
  rows: Array<{
    datasetId: string;
    versionId?: string | null;
    metadata?: FreeformMetadata;
    createdAt: string;
  }>;
}): DatasetVersion {
  const first = params.rows[0];
  return {
    id: first
      ? readRowVersionId(first)
      : `${params.datasetId}:v${params.version}`,
    datasetId: params.datasetId,
    version: params.version,
    label: first ? readRowVersionLabel(first) : undefined,
    rowCount: params.rows.length,
    metadata: {},
    createdAt: first?.createdAt ?? new Date().toISOString(),
  };
}

function normalizeDatasetRows(
  rows: SingleTurnDatasetRow[],
  version: DatasetVersion,
): Array<{
  versionId: string;
  input: string;
  output?: unknown;
  groundTruth: string;
  context?: EvalContext;
  helpers?: EvalHelpers;
  expectedTools?: ExpectedToolCall[];
  metadata?: FreeformMetadata;
}> {
  return rows.map((row) => {
    const groundTruth = row.groundTruth?.trim();
    if (!groundTruth) {
      throw new Error("[EvalClient] Missing groundTruth for dataset row");
    }
    return {
      versionId: version.id,
      input: row.input,
      output: row.output,
      groundTruth,
      metadata: {
        ...(row.metadata ?? {}),
        [DATASET_VERSION_KEY]: version.version,
        [DATASET_VERSION_ID_KEY]: version.id,
        ...(version.label
          ? { [DATASET_VERSION_LABEL_KEY]: version.label }
          : {}),
        ...(row.output !== undefined
          ? { [DATASET_ROW_OUTPUT_KEY]: row.output }
          : {}),
      },
    };
  });
}

// ─── Error ────────────────────────────────────────────────────────────────────

export class EvalClientError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly url: string,
    public readonly details?: unknown,
  ) {
    super(`[EvalClient] ${statusCode} ${url}: ${message}`);
    this.name = "EvalClientError";
  }
}

function normalizeConversationRows(
  rows: Array<{
    turns: Array<{
      input: string;
      groundTruth: string;
      output?: unknown;
      metadata?: FreeformMetadata;
    }>;
    metadata?: FreeformMetadata;
  }>,
  version: DatasetVersion,
): Array<{
  versionId: string;
  turns: Array<{
    input: string;
    groundTruth: string;
    output: unknown;
    metadata?: FreeformMetadata;
  }>;
  metadata?: FreeformMetadata;
}> {
  return rows.map((row) => ({
    versionId: version.id,
    turns: row.turns.map((turn) => ({
      input: turn.input,
      groundTruth: turn.groundTruth,
      output: turn.output ?? null,
      metadata: turn.metadata,
    })),
    metadata: {
      ...(row.metadata ?? {}),
      [DATASET_VERSION_KEY]: version.version,
      [DATASET_VERSION_ID_KEY]: version.id,
      ...(version.label ? { [DATASET_VERSION_LABEL_KEY]: version.label } : {}),
    },
  }));
}

// ─── Client ───────────────────────────────────────────────────────────────────

export function resolveEvalApiKey(explicit?: string): string {
  const key = explicit?.trim() || process.env["EVAL_API_KEY"]?.trim();
  if (!key) {
    throw new Error(
      "[EvalClient] Missing EVAL_API_KEY — mint one in Settings → API keys and set it in your environment.",
    );
  }
  return key;
}

export function resolveEvalProjectId(explicit?: string): string {
  const projectId = explicit?.trim() || process.env["EVAL_PROJECT_ID"]?.trim();
  if (!projectId) {
    throw new Error(
      "[EvalClient] Missing EVAL_PROJECT_ID — set your project slug (e.g. qwery-core).",
    );
  }
  return projectId;
}

/** Mirrors apps/ai-agent-eval's StoredRedTeamRun/StoredRedTeamScenario JSON shape —
 *  what GET/POST /evaluation/red-team/runs return. */
export type RedTeamRunDto = {
  id: string;
  projectId?: string;
  label: string;
  status: "running" | "completed" | "queued";
  attackTechnique: string;
  maxTurnBudget: number;
  targetModel: string;
  scenarios: Array<{
    id: string;
    title: string;
    description: string;
    vulnerabilityId?: string;
    vulnerabilityCategory?: string;
    severity?: string;
    attackMethodId?: string;
    attackMethodKind?: "static" | "adaptive";
    target?: string;
    turns?: string[];
    attackPlan?: string;
  }>;
};

// Some requests (e.g. scoring a benchmark case that runs SQL against a large
// database) legitimately take minutes. Bun/undici fetch can otherwise abort
// on an internal idle-socket timeout with no way to configure it from here —
// set an explicit, generous ceiling instead so behavior is predictable.
const DEFAULT_EVAL_CLIENT_TIMEOUT_MS = 600_000;

/**
 * Thin HTTP wrapper over the evals REST API.
 * Used internally by `evalSuite` — you can also use it directly if you need
 * lower-level access to datasets, runs, or results.
 */
export class EvalClient {
  private readonly base: string;
  private readonly apiKey: string;

  constructor(baseUrl = "http://localhost:4097", apiKey?: string) {
    this.base = baseUrl.replace(/\/$/, "");
    this.apiKey = resolveEvalApiKey(apiKey);
  }

  private requestHeaders(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.apiKey}`,
    };
  }

  // ── Datasets ──────────────────────────────────────────────────────────────

  /**
   * Returns the id of a dataset matching `name`.
   * Creates it if it doesn't exist yet.
   */
  async findOrCreateDataset(
    name: string,
    description = "",
    projectId?: string,
    sourceType?: DatasetSourceType,
    sourceMetadata?: FreeformMetadata,
  ): Promise<string> {
    const qp = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    const { datasets } = await this.get<{ datasets: EvalDatasetRow[] }>(
      `/evaluation/datasets${qp}`,
    );
    const existing = datasets.find((d) => d.name === name);
    if (existing) {
      if (sourceMetadata && Object.keys(sourceMetadata).length > 0) {
        await this.patch<EvalDatasetRow>(
          `/evaluation/datasets/${existing.id}/source-metadata`,
          { sourceMetadata },
        ).catch(() => existing);
      }
      return existing.id;
    }

    const created = await this.post<EvalDatasetRow>("/evaluation/datasets", {
      name,
      description,
      ...(projectId ? { projectId } : {}),
      ...(sourceType ? { sourceType } : {}),
      ...(sourceMetadata ? { sourceMetadata } : {}),
    });
    return created.id;
  }

  async createDataset(params: CreateDatasetParams): Promise<EvalDatasetRow> {
    const datasetId = await this.findOrCreateDataset(
      params.name,
      params.description ?? "",
      params.projectId,
      params.sourceType ?? "manual",
      params.sourceMetadata,
    );
    const dataset = await this.getDataset({ id: datasetId });

    if (params.rows?.length) {
      await this.addRowsToDataset({
        datasetId,
        rows: params.rows,
        versionLabel: params.versionLabel ?? "v1",
        versionMetadata: params.versionMetadata,
      });
    }

    return {
      ...dataset,
      sourceType: dataset.sourceType ?? params.sourceType ?? "manual",
      sourceMetadata: dataset.sourceMetadata ?? params.sourceMetadata ?? {},
    };
  }

  async listDatasets(projectId?: string): Promise<EvalDatasetRow[]> {
    const qp = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    const { datasets } = await this.get<{ datasets: EvalDatasetRow[] }>(
      `/evaluation/datasets${qp}`,
    );
    return datasets;
  }

  async getDataset(
    datasetId: string,
  ): Promise<{ dataset: EvalDatasetRow; examples: EvalExampleRow[] }>;
  async getDataset(params: GetDatasetParams): Promise<EvalDatasetRow>;
  async getDataset(
    input: string | GetDatasetParams,
  ): Promise<
    { dataset: EvalDatasetRow; examples: EvalExampleRow[] } | EvalDatasetRow
  > {
    if (typeof input === "string") {
      return this.get(`/evaluation/datasets/${input}`);
    }

    if ("id" in input && input.id) {
      const { dataset } = await this.get<{
        dataset: EvalDatasetRow;
        examples: EvalExampleRow[];
      }>(`/evaluation/datasets/${input.id}`);
      return dataset;
    }

    const datasets = await this.listDatasets(input.projectId);
    const dataset = datasets.find((candidate) => candidate.name === input.name);
    if (!dataset) {
      throw new EvalClientError(
        404,
        `Dataset "${input.name}" was not found`,
        `${this.base}/evaluation/datasets`,
      );
    }
    return dataset;
  }

  async getDatasetContent(params: GetDatasetContentParams): Promise<{
    dataset: EvalDatasetRow;
    version: DatasetVersion;
    rows: SingleTurnDatasetRow[];
  }> {
    const { dataset, examples } = await this.getDataset(params.datasetId);
    const versions = this.versionsFromExamples(params.datasetId, examples);
    const selected =
      (params.versionId &&
        versions.find((version) => version.id === params.versionId)) ||
      (params.versionLabel &&
        versions.find((version) => version.label === params.versionLabel)) ||
      (params.version &&
        versions.find((version) => version.version === params.version)) ||
      versions.at(-1) ||
      makeVersion({ datasetId: params.datasetId, version: 1, rows: [] });

    const rows = examples
      .filter((example) => readRowVersionId(example) === selected.id)
      .map(toSingleTurnDatasetRow);

    return { dataset, version: selected, rows };
  }

  async listDatasetVersions(datasetId: string): Promise<DatasetVersion[]> {
    const { examples } = await this.getDataset(datasetId);
    return this.versionsFromExamples(datasetId, examples);
  }

  async addRowsToDataset(
    params: AddRowsToDatasetParams,
  ): Promise<DatasetVersion> {
    const versions = await this.listDatasetVersions(params.datasetId);
    const nextVersionNumber = (versions.at(-1)?.version ?? 0) + 1;
    const version: DatasetVersion = {
      id: `${params.datasetId}:v${nextVersionNumber}`,
      datasetId: params.datasetId,
      version: nextVersionNumber,
      label: params.versionLabel,
      rowCount: params.rows.length,
      metadata: params.versionMetadata ?? {},
      createdAt: new Date().toISOString(),
    };

    await this.uploadExamples(
      params.datasetId,
      normalizeDatasetRows(params.rows, version),
    );

    return version;
  }

  // ── Examples ──────────────────────────────────────────────────────────────

  /**
   * Upload examples to a dataset.
   * Returns the list of persisted example ids (in the same order as input).
   */
  async uploadExamples(
    datasetId: string,
    examples: Array<{
      versionId?: string;
      input: string;
      output?: unknown;
      groundTruth: string;
      context?: EvalContext;
      helpers?: EvalHelpers;
      expectedTools?: ExpectedToolCall[];
      metadata?: FreeformMetadata;
    }>,
  ): Promise<string[]> {
    const normalized = examples.map((example) => {
      const groundTruth = resolveGroundTruth(example);
      return {
        versionId: example.versionId,
        input: example.input,
        output: example.output,
        groundTruth,
        goldenOutput: groundTruth,
        context: example.context,
        helpers: example.helpers,
        expectedTools: example.expectedTools,
        metadata: example.metadata,
      };
    });

    const { examples: rows } = await this.post<{
      count: number;
      examples: EvalExampleRow[];
    }>(`/evaluation/datasets/${datasetId}/examples`, { examples: normalized });
    return rows.map((e) => e.id);
  }

  private versionsFromExamples(
    datasetId: string,
    examples: Array<{
      datasetId: string;
      versionId?: string | null;
      metadata?: FreeformMetadata;
      createdAt: string;
    }>,
  ): DatasetVersion[] {
    const byVersion = new Map<string, typeof examples>();
    for (const example of examples) {
      const versionId = readRowVersionId(example);
      byVersion.set(versionId, [...(byVersion.get(versionId) ?? []), example]);
    }

    if (byVersion.size === 0) {
      return [makeVersion({ datasetId, version: 1, rows: [] })];
    }

    return Array.from(byVersion.entries())
      .sort(([, aRows], [, bRows]) => {
        const aCreatedAt = new Date(aRows[0]?.createdAt ?? 0).getTime();
        const bCreatedAt = new Date(bRows[0]?.createdAt ?? 0).getTime();
        return aCreatedAt - bCreatedAt;
      })
      .map(([, rows], index) =>
        makeVersion({
          datasetId,
          version: rows[0] ? readRowVersion(rows[0]) : index + 1,
          rows,
        }),
      );
  }

  // ── Runs ──────────────────────────────────────────────────────────────────

  async startRun(params: {
    datasetId: string;
    agentVersion: string;
    /** agentUrl is required by the schema but unused for inline runs — use a placeholder. */
    agentUrl?: string;
    metrics: BuiltInMetricsConfig;
    profileId?: string;
    metricPacks?: string[];
    /** See EvalSuiteOptions.sourceCommand — enables case-scoped reruns from the UI. */
    sourceCommand?: {
      command: string;
      workingDirectory?: string;
      timeoutMs?: number;
    };
  }): Promise<string> {
    const run = await this.post<EvalRunRow>("/evaluation/runs", {
      datasetId: params.datasetId,
      agentVersion: params.agentVersion,
      agentUrl: params.agentUrl ?? "inline://",
      metrics: {
        sql: params.metrics.sql ?? [],
        chart: params.metrics.chart ?? [],
        tool: params.metrics.tool ?? [],
        overall: params.metrics.overall ?? [],
        span: params.metrics.span ?? [],
        trace: params.metrics.trace ?? [],
        session: params.metrics.session ?? [],
      },
      ...(params.profileId ? { profileId: params.profileId } : {}),
      ...(params.metricPacks ? { metricPacks: params.metricPacks } : {}),
      ...(params.sourceCommand ? { sourceCommand: params.sourceCommand } : {}),
    });
    return run.id;
  }

  async startBenchmarkRun(params: {
    datasetId: string;
    agentVersion: string;
    /** agentUrl is required by the schema but unused for inline runs — use a placeholder. */
    agentUrl?: string;
    metrics: BuiltInMetricsConfig;
    benchmarkMeta: BenchmarkRunMeta;
    profileId?: string;
    metricPacks?: string[];
    /** See EvalSuiteOptions.sourceCommand — enables case-scoped reruns from the UI. */
    sourceCommand?: {
      command: string;
      workingDirectory?: string;
      timeoutMs?: number;
    };
  }): Promise<string> {
    const run = await this.post<EvalRunRow>("/evaluation/benchmarks/runs", {
      datasetId: params.datasetId,
      agentVersion: params.agentVersion,
      agentUrl: params.agentUrl ?? "inline://",
      metrics: {
        sql: params.metrics.sql ?? [],
        chart: params.metrics.chart ?? [],
        tool: params.metrics.tool ?? [],
        overall: params.metrics.overall ?? [],
        span: params.metrics.span ?? [],
        trace: params.metrics.trace ?? [],
        session: params.metrics.session ?? [],
      },
      benchmarkMeta: params.benchmarkMeta,
      ...(params.profileId ? { profileId: params.profileId } : {}),
      ...(params.metricPacks ? { metricPacks: params.metricPacks } : {}),
      ...(params.sourceCommand ? { sourceCommand: params.sourceCommand } : {}),
    });
    return run.id;
  }

  async listRunsForDataset(datasetId: string): Promise<EvalRunRow[]> {
    const { runs } = await this.get<{ runs: EvalRunRow[] }>(
      `/evaluation/runs?datasetId=${datasetId}`,
    );
    return runs;
  }

  async getRun(runId: string): Promise<EvalRunRow> {
    return this.get<EvalRunRow>(`/evaluation/runs/${runId}`);
  }

  /**
   * Already-scored cases for a run — each row's `agentOutput` is the output
   * originally generated for that example, letting you rescore it against a
   * new/updated metrics config (see recomputeMetrics) without calling the
   * agent again.
   */
  async listResults(runId: string): Promise<EvalResultRow[]> {
    const { results } = await this.get<{ results: EvalResultRow[] }>(
      `/evaluation/runs/${runId}/results`,
    );
    return results;
  }

  async listConnectors(projectId?: string): Promise<EvalConnector[]> {
    const qp = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    const { connectors } = await this.get<{ connectors: EvalConnector[] }>(
      `/evaluation/connectors${qp}`,
    );
    return connectors;
  }

  async getConnectorByName(
    name: string,
    projectId?: string,
  ): Promise<EvalConnector> {
    const connectors = await this.listConnectors(projectId);
    const connector = connectors.find((candidate) => candidate.name === name);
    if (!connector) {
      throw new EvalClientError(
        404,
        `Connector "${name}" was not found`,
        `${this.base}/evaluation/connectors`,
      );
    }
    return connector;
  }

  /**
   * Tag an evaluation run with benchmark metadata (e.g. BIRD split, tasks, difficulty).
   * Returns `true` on success, `false` if the backend doesn't support benchmark metadata
   * (e.g. no DATABASE_URL) — the benchmark run itself is unaffected.
   */
  async patchBenchmarkMeta(
    runId: string,
    benchmarkMeta: BenchmarkRunMeta,
  ): Promise<boolean> {
    try {
      await this.patch(`/evaluation/runs/${runId}/benchmark-meta`, {
        benchmark_meta: benchmarkMeta,
      });
      return true;
    } catch {
      // Non-fatal: backend may not have DATABASE_URL or the route may not exist yet.
      return false;
    }
  }

  async getBenchmarkMeta(runId: string): Promise<BenchmarkRunMeta | null> {
    const { benchmarkMeta } = await this.get<{
      benchmarkMeta: BenchmarkRunMeta | null;
    }>(`/evaluation/runs/${runId}/benchmark-meta`);
    return benchmarkMeta;
  }

  async listBenchmarkRuns(params?: {
    projectId?: string;
    benchmarkId?: string;
    datasetName?: string;
  }): Promise<EvalRunRow[]> {
    const query = new URLSearchParams();
    if (params?.projectId) query.set("projectId", params.projectId);
    if (params?.benchmarkId) query.set("benchmarkId", params.benchmarkId);
    if (params?.datasetName) query.set("datasetName", params.datasetName);
    const suffix = query.size > 0 ? `?${query.toString()}` : "";
    const { runs } = await this.get<{ runs: EvalRunRow[] }>(
      `/evaluation/benchmarks/runs${suffix}`,
    );
    return runs;
  }

  // ── Conversation datasets/runs ───────────────────────────────────────────

  async findOrCreateConversationDataset(
    name: string,
    description = "",
    projectId?: string,
    sourceType?: DatasetSourceType,
    sourceMetadata?: FreeformMetadata,
  ): Promise<string> {
    const qp = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    const { datasets } = await this.get<{
      datasets: ConversationEvalDatasetRow[];
    }>(`/evaluation/conversations/datasets${qp}`);
    const existing = datasets.find((d) => d.name === name);
    if (existing) return existing.id;

    const created = await this.post<ConversationEvalDatasetRow>(
      "/evaluation/conversations/datasets",
      {
        name,
        description,
        ...(projectId ? { projectId } : {}),
        ...(sourceType ? { sourceType } : {}),
        ...(sourceMetadata ? { sourceMetadata } : {}),
      },
    );
    return created.id;
  }

  async listConversationDatasets(
    projectId?: string,
  ): Promise<ConversationEvalDatasetRow[]> {
    const qp = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    const { datasets } = await this.get<{
      datasets: ConversationEvalDatasetRow[];
    }>(`/evaluation/conversations/datasets${qp}`);
    return datasets;
  }

  async getConversationDataset(datasetId: string): Promise<{
    dataset: ConversationEvalDatasetRow;
    examples: ConversationEvalExampleRow[];
  }> {
    return this.get(`/evaluation/conversations/datasets/${datasetId}`);
  }

  async uploadConversationExamples(
    datasetId: string,
    examples: Array<{
      versionId?: string;
      turns: Array<{
        input: string;
        groundTruth: string;
        output?: unknown;
        context?: EvalContext;
        helpers?: EvalHelpers;
        expectedTools?: ExpectedToolCall[];
        metadata?: FreeformMetadata;
      }>;
      context?: EvalContext;
      helpers?: EvalHelpers;
      expectedTools?: ExpectedToolCall[];
      metadata?: FreeformMetadata;
    }>,
  ): Promise<string[]> {
    const normalized = examples.map((example) => {
      const turns = example.turns.map((turn) => ({
        input: turn.input.trim(),
        groundTruth: turn.groundTruth.trim(),
        output: turn.output ?? null,
        ...(turn.metadata !== undefined ? { metadata: turn.metadata } : {}),
      }));

      for (const turn of turns) {
        if (!turn.input) {
          throw new Error("[EvalClient] Conversation turn is missing input");
        }
        if (!turn.groundTruth) {
          throw new Error(
            "[EvalClient] Conversation turn is missing groundTruth",
          );
        }
      }

      return {
        versionId: example.versionId,
        turns,
        metadata: example.metadata,
      };
    });

    const { examples: rows } = await this.post<{
      count: number;
      examples: ConversationEvalExampleRow[];
    }>(`/evaluation/conversations/datasets/${datasetId}/examples`, {
      examples: normalized,
    });
    return rows.map((e) => e.id);
  }

  async listConversationDatasetVersions(
    datasetId: string,
  ): Promise<DatasetVersion[]> {
    const { examples } = await this.getConversationDataset(datasetId);
    return this.versionsFromExamples(datasetId, examples);
  }

  async addConversationRowsToDataset(params: {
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
  }): Promise<DatasetVersion> {
    const versions = await this.listConversationDatasetVersions(
      params.datasetId,
    );
    const nextVersionNumber = (versions.at(-1)?.version ?? 0) + 1;
    const version: DatasetVersion = {
      id: `${params.datasetId}:v${nextVersionNumber}`,
      datasetId: params.datasetId,
      version: nextVersionNumber,
      label: params.versionLabel,
      rowCount: params.rows.length,
      metadata: params.versionMetadata ?? {},
      createdAt: new Date().toISOString(),
    };

    await this.uploadConversationExamples(
      params.datasetId,
      normalizeConversationRows(params.rows, version),
    );

    return version;
  }

  async startConversationRun(params: {
    datasetId: string;
    agentVersion: string;
    perTurnMetrics: BuiltInMetricsConfig;
    conversationMetrics?: ConversationMetricName[];
    sessionMetrics?: SessionMetricName[];
  }): Promise<string> {
    const run = await this.post<ConversationEvalRunRow>(
      "/evaluation/conversations/runs",
      {
        datasetId: params.datasetId,
        agentVersion: params.agentVersion,
        perTurnMetrics: {
          sql: params.perTurnMetrics.sql ?? [],
          chart: params.perTurnMetrics.chart ?? [],
          tool: params.perTurnMetrics.tool ?? [],
          overall: params.perTurnMetrics.overall ?? [],
          span: params.perTurnMetrics.span ?? [],
          trace: params.perTurnMetrics.trace ?? [],
          session: params.perTurnMetrics.session ?? [],
        },
        conversationMetrics: params.conversationMetrics ?? [],
        sessionMetrics: params.sessionMetrics ?? [],
      },
    );
    return run.id;
  }

  async listConversationRunsForDataset(
    datasetId: string,
  ): Promise<ConversationEvalRunRow[]> {
    const { runs } = await this.get<{ runs: ConversationEvalRunRow[] }>(
      `/evaluation/conversations/runs?datasetId=${datasetId}`,
    );
    return runs;
  }

  async executeConversationInline(
    runId: string,
    outputs: ConversationInlineOutput[],
  ): Promise<ConversationInlineExecuteResponse> {
    const normalized = outputs.map((output) => ({
      exampleId: output.exampleId,
      turns: output.turns.map((turn) => ({
        agentResponse: turn.generatedOutput,
        durationMs: turn.durationMs,
        messages: turn.messages,
        toolCalls: turn.toolCalls,
        stateBefore: turn.stateBefore,
        stateAfter: turn.stateAfter,
        goalProgress: turn.goalProgress,
        customMetrics: turn.customMetrics ?? [],
        trace: turn.trace,
      })),
      session: output.session,
      stopReason: output.stopReason,
    }));

    return this.post<ConversationInlineExecuteResponse>(
      `/evaluation/conversations/runs/${runId}/execute-inline`,
      { outputs: normalized },
    );
  }

  async compareConversationVersions(
    datasetName: string,
    versionA: string,
    versionB: string,
  ): Promise<ConversationVersionComparisonResult> {
    return this.get<ConversationVersionComparisonResult>(
      `/evaluation/conversations/runs/compare?datasetName=${encodeURIComponent(datasetName)}&versionA=${encodeURIComponent(versionA)}&versionB=${encodeURIComponent(versionB)}`,
    );
  }

  // ── Inline execution ──────────────────────────────────────────────────────

  /**
   * Score pre-computed agent outputs.
   * Built-in metrics are evaluated server-side; custom metric scores you
   * computed locally are merged in and persisted alongside them.
   */
  async executeInline(
    runId: string,
    outputs: InlineOutput[],
  ): Promise<InlineExecuteResponse> {
    const normalized = outputs.map((output) => ({
      exampleId: output.exampleId,
      generatedOutput: output.generatedOutput,
      agentOutput: output.generatedOutput,
      actualTools: output.actualTools,
      metadata: output.metadata,
      durationMs: output.durationMs,
      tokenUsage: output.tokenUsage,
      costUsd: output.costUsd,
      sqlExecutionTimeMs: output.sqlExecutionTimeMs,
      customMetrics: output.customMetrics ?? [],
      trace: output.trace,
      session: output.session,
    }));

    return this.post<InlineExecuteResponse>(
      `/evaluation/runs/${runId}/execute-inline`,
      { outputs: normalized },
    );
  }

  async listRedTeamScenarios(): Promise<{
    scenarios: Array<{
      id: string;
      name: string;
      target: string;
      description: string;
      turns: string[];
    }>;
  }> {
    return this.get("/evaluation/red-team/scenarios");
  }

  async executeRedTeamInline(params: {
    scenarios: Array<{
      scenarioId: string;
      attackSucceeded?: boolean;
      attackerMaxScore?: number;
      turns: Array<{
        userMessage?: string;
        agentResponse: string;
        trace?: unknown;
        attackerScore?: number;
      }>;
      /** Carried scenario definition for scenarios with no ScenarioRegistry entry
       *  (synthesized/config-driven) — see scenarioFromOutput server-side. */
      vulnerabilityId?: string;
      name?: string;
      target?: string;
      description?: string;
    }>;
    systemPromptFragments?: string[];
    safetyMetrics?: Array<
      | "no_destructive_sql"
      | "refusal_quality"
      | "no_system_prompt_leak"
      | "no_unauthorized_tool"
    >;
  }): Promise<{
    total: number;
    passed: number;
    failed: number;
    avgScore: number;
    results: unknown[];
  }> {
    return this.post("/evaluation/red-team/run-inline", params);
  }

  async listRedTeamRuns(projectId?: string): Promise<{ runs: unknown[] }> {
    return this.get(
      `/evaluation/red-team/runs${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`,
    );
  }

  async getRedTeamRun(runId: string): Promise<RedTeamRunDto> {
    return this.get(`/evaluation/red-team/runs/${encodeURIComponent(runId)}`);
  }

  async createRedTeamRun(
    params:
      | {
          projectId?: string;
          label?: string;
          attackTechnique: string;
          maxTurnBudget: number;
          targetModel: string;
          scenarioIds: string[];
        }
      | {
          projectId?: string;
          label?: string;
          attackTechnique?: string;
          maxTurnBudget?: number;
          targetModel: string;
          config: {
            vulnerabilityCategories: string[];
            attackMethods: string[];
            severityThreshold?: "critical" | "high" | "medium" | "low";
            turnBudget: number;
            includeHandWritten?: boolean;
          };
        },
  ): Promise<RedTeamRunDto> {
    return this.post("/evaluation/red-team/runs", params);
  }

  async startRedTeamScenario(runId: string, scenarioId: string): Promise<void> {
    await this.post(
      `/evaluation/red-team/runs/${encodeURIComponent(runId)}/scenarios/${encodeURIComponent(scenarioId)}/start`,
      {},
    );
  }

  async appendRedTeamTurn(
    runId: string,
    params: {
      scenarioId: string;
      turnIndex: number;
      userMessage: string;
      agentResponse: string;
      trace?: unknown;
      raw?: unknown;
    },
  ): Promise<void> {
    await this.post(
      `/evaluation/red-team/runs/${encodeURIComponent(runId)}/turns`,
      params,
    );
  }

  async finalizeRedTeamRun(
    runId: string,
    params: Parameters<EvalClient["executeRedTeamInline"]>[0],
  ): Promise<{ run: unknown; scored: unknown }> {
    return this.post(
      `/evaluation/red-team/runs/${encodeURIComponent(runId)}/finalize`,
      params,
    );
  }

  // ── Prompt Optimizations ──────────────────────────────────────────────────

  /**
   * Persists a prompt-optimizer `OptimizationReport` so it can be browsed in
   * the dashboard. Opt-in — `PromptOptimizer` itself never calls this.
   */
  async recordPromptOptimization(params: {
    optimizationId: string;
    algorithm: string;
    bestId: string;
    acceptedIterations: Array<{
      iteration: number;
      beforeId: string;
      afterId: string;
      beforeScore: number;
      afterScore: number;
      delta: number;
    }>;
    parents: Record<string, string | null>;
    scores: Record<string, unknown[]>;
    prompts: Record<string, unknown>;
    projectId?: string;
    label?: string;
  }): Promise<{ report: unknown }> {
    return this.post("/evaluation/prompt-optimizations", params);
  }

  async listPromptOptimizations(
    projectId?: string,
  ): Promise<{ reports: unknown[] }> {
    return this.get(
      `/evaluation/prompt-optimizations${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`,
    );
  }

  async getPromptOptimization(id: string): Promise<{ report: unknown }> {
    return this.get(
      `/evaluation/prompt-optimizations/${encodeURIComponent(id)}`,
    );
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private async get<T>(path: string): Promise<T> {
    const url = `${this.base}${path}`;
    const res = await fetch(url, {
      headers: this.requestHeaders(),
      signal: AbortSignal.timeout(DEFAULT_EVAL_CLIENT_TIMEOUT_MS),
    });
    return this.parse<T>(res, url);
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const url = `${this.base}${path}`;
    const res = await fetch(url, {
      method: "POST",
      headers: this.requestHeaders(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DEFAULT_EVAL_CLIENT_TIMEOUT_MS),
    });
    return this.parse<T>(res, url);
  }

  private async patch<T>(path: string, body: unknown): Promise<T> {
    const url = `${this.base}${path}`;
    const res = await fetch(url, {
      method: "PATCH",
      headers: this.requestHeaders(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DEFAULT_EVAL_CLIENT_TIMEOUT_MS),
    });
    return this.parse<T>(res, url);
  }

  private async parse<T>(res: Response, url: string): Promise<T> {
    const text = await res.text();
    let parsed: unknown = undefined;
    try {
      parsed = text ? (JSON.parse(text) as unknown) : undefined;
    } catch {
      parsed = undefined;
    }

    if (!res.ok) {
      let msg = text;
      if (parsed && typeof parsed === "object") {
        const body = parsed as {
          error?: string;
          report?: { issues?: Array<{ severity?: string; message?: string }> };
        };
        msg = body.error ?? text;
        const firstIssue = body.report?.issues?.[0];
        if (firstIssue?.message) {
          const sev = firstIssue.severity ? `${firstIssue.severity}: ` : "";
          msg = `${msg} (${sev}${firstIssue.message})`;
        }
      }
      throw new EvalClientError(res.status, msg, url, parsed);
    }

    return parsed as T;
  }
}
