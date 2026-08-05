import { v4 as uuidv4 } from "uuid";
import { validateSqlSyntax } from "./sql/sql-structure";

// ─── Branded IDs ─────────────────────────────────────────────────────────────

export type DatasetId = string & { readonly __brand: "DatasetId" };
export type DatasetExampleId = string & {
  readonly __brand: "DatasetExampleId";
};
export type EvaluationRunId = string & { readonly __brand: "EvaluationRunId" };
export type EvaluationResultId = string & {
  readonly __brand: "EvaluationResultId";
};

export function newDatasetId(): DatasetId {
  return uuidv4() as DatasetId;
}
export function newDatasetExampleId(): DatasetExampleId {
  return uuidv4() as DatasetExampleId;
}
export function newEvaluationRunId(): EvaluationRunId {
  return uuidv4() as EvaluationRunId;
}
export function newEvaluationResultId(): EvaluationResultId {
  return uuidv4() as EvaluationResultId;
}

// ─── Metric Categories ────────────────────────────────────────────────────────

/**
 * SQL metrics — evaluate the generated SQL query against a golden query.
 *
 * sql_exact_match       — byte-for-byte equal after whitespace normalisation
 * sql_normalized_match  — case-insensitive, keyword-normalised comparison
 * sql_syntax_valid      — parses the output with a supported SQL dialect
 */
export type SqlMetricName =
  | "sql_exact_match"
  | "sql_normalized_match"
  | "sql_syntax_valid"
  | "sql_execution_valid"
  | "execution_accuracy"
  | "table_retrieval_f1"
  | "column_mapping_f1"
  | "join_key_f1"
  | "predicate_f1"
  | "query_decomposition_score";

export const SQL_METRICS: SqlMetricName[] = [
  "sql_exact_match",
  "sql_normalized_match",
  "sql_syntax_valid",
  "sql_execution_valid",
  "execution_accuracy",
  "table_retrieval_f1",
  "column_mapping_f1",
  "join_key_f1",
  "predicate_f1",
  "query_decomposition_score",
];

/**
 * Chart metrics — evaluate an SVG / chart config output.
 *
 * chart_svg_valid       — output contains a well-formed <svg> element
 * chart_type_match      — the chart type (bar/line/pie/…) matches the golden
 * chart_svg_similarity  — compares data values, labels and mark count between generated and golden SVG
 * chart_data_present    — SVG contains data-carrying elements (rect/circle/path/polyline)
 */
export type ChartMetricName =
  | "chart_svg_valid"
  | "chart_type_match"
  | "chart_svg_similarity"
  | "chart_data_present";

export const CHART_METRICS: ChartMetricName[] = [
  "chart_svg_valid",
  "chart_type_match",
  "chart_svg_similarity",
  "chart_data_present",
];

/**
 * Tool metrics — evaluate whether the agent called the right tool(s).
 *
 * tool_called           — the expected tool name appears in the output
 * tool_args_exact       — tool arguments match the golden exactly (JSON equality)
 * tool_args_similarity  — fuzzy match of serialised tool arguments
 * tool_sequence_correct — tool call order matches golden sequence (JSON array)
 */
export type ToolMetricName =
  | "tool_called"
  | "tool_args_exact"
  | "tool_args_similarity"
  | "tool_sequence_correct";

export const TOOL_METRICS: ToolMetricName[] = [
  "tool_called",
  "tool_args_exact",
  "tool_args_similarity",
  "tool_sequence_correct",
];

/**
 * Overall metrics — generic output quality, not tied to a specific artifact type.
 *
 * exact_match           — exact string equality (normalised)
 * string_similarity     — Levenshtein-based similarity score (0–1)
 * pass_fail             — binary: passes if similarity >= threshold
 * json_exact_match      — deep structural JSON equality
 * contains_match        — golden output is contained within agent output
 * task_completion       — did the output satisfy the requested task intent
 * argument_correctness  — exact-match ratio for expected tool argument objects
 * tool_correctness      — expected tool intents are present in the response
 * step_efficiency       — avoids unnecessarily long multi-step responses
 * plan_adherence        — follows expected step ordering from golden output
 * plan_quality          — response has a coherent actionable plan structure
 */
export type OverallMetricName =
  | "exact_match"
  | "string_similarity"
  | "pass_fail"
  | "json_exact_match"
  | "contains_match";

export const OVERALL_METRICS: OverallMetricName[] = [
  "exact_match",
  "string_similarity",
  "pass_fail",
  "json_exact_match",
  "contains_match",
];

export type SpanMetricName =
  | "faithfulness"
  | "relevance"
  | "instruction_adherence"
  | "tool_selection_accuracy"
  | "argument_correctness"
  | "reasoning_quality"
  | "context_precision"
  | "context_recall"
  | "execution_success_rate"
  | "exception_rate"
  | "runtime_ms"
  | "latency_ms"
  | "retry_count";

export const SPAN_METRICS: SpanMetricName[] = [
  "faithfulness",
  "relevance",
  "instruction_adherence",
  "tool_selection_accuracy",
  "argument_correctness",
  "reasoning_quality",
  "context_precision",
  "context_recall",
  "execution_success_rate",
  "exception_rate",
  "runtime_ms",
  "latency_ms",
  "retry_count",
];

export type TraceMetricName =
  | "exact_match"
  | "soft_f1"
  | "recovery_success"
  | "cost_per_trace"
  | "time_to_final_answer_ms"
  | "failure_mode"
  | "tool_efficiency"
  | "agentic_planning_quality"
  | "goal_completion"
  | "trajectory_quality"
  | "answer_correctness"
  | "final_answer_faithfulness"
  | "bird_execution_accuracy"
  | "bird_valid_efficiency_score"
  | "bird_soft_f1"
  | "bird_success_rate";

export const TRACE_METRICS: TraceMetricName[] = [
  "exact_match",
  "soft_f1",
  "recovery_success",
  "cost_per_trace",
  "time_to_final_answer_ms",
  "failure_mode",
  "tool_efficiency",
  "agentic_planning_quality",
  "goal_completion",
  "trajectory_quality",
  "answer_correctness",
  "final_answer_faithfulness",
  "bird_execution_accuracy",
  "bird_valid_efficiency_score",
  "bird_soft_f1",
  "bird_success_rate",
];

export type SessionMetricName =
  | "task_completion_rate"
  | "session_satisfaction_proxy"
  | "cost_per_success"
  | "session_success"
  | "consistency"
  | "context_retention"
  | "user_correction_recovery";

export const SESSION_METRICS: SessionMetricName[] = [
  "task_completion_rate",
  "session_satisfaction_proxy",
  "cost_per_success",
  "session_success",
  "consistency",
  "context_retention",
  "user_correction_recovery",
];

export type EvalMetricLevel = "span" | "trace" | "session";
export type EvalMetricComponent = "llm" | "code" | "system";
export type EvalMetricKind = "score" | "measurement" | "classification";
export type EvalMetricUnit = "ms" | "usd" | "count" | "ratio" | "label";

export type EvalSpanEvidence = {
  spanId?: string;
  parentSpanId?: string;
  name: string;
  component: EvalMetricComponent;
  input?: string;
  output?: string;
  expectedOutput?: string;
  toolName?: string;
  toolArguments?: unknown;
  expectedToolName?: string;
  expectedToolArguments?: unknown;
  startedAt?: string;
  endedAt?: string;
  latencyMs?: number;
  runtimeMs?: number;
  retryCount?: number;
  error?: string;
  metadata?: Record<string, unknown>;
};

export type EvalTraceEvidence = {
  traceId?: string;
  spans?: EvalSpanEvidence[];
  totalLatencyMs?: number;
  costUsd?: number;
  finalOutput?: string;
  expectedOutput?: string;
  failureMode?: string;
  metadata?: Record<string, unknown>;
};

export type EvalSessionEvidence = {
  sessionId?: string;
  traces?: EvalTraceEvidence[];
  turnCount?: number;
  totalCostUsd?: number;
  userCorrections?: number;
  completed?: boolean;
  metadata?: Record<string, unknown>;
};

// ─── Unified metric name + category ──────────────────────────────────────────

export type MetricCategory =
  | "sql"
  | "chart"
  | "tool"
  | "overall"
  | "span"
  | "trace"
  | "session"
  | "custom";
export type MetricName =
  | SqlMetricName
  | ChartMetricName
  | ToolMetricName
  | OverallMetricName
  | SpanMetricName
  | TraceMetricName
  | SessionMetricName;

/** Config object that declares which metrics to run, grouped by category. */
export type EvaluationMetricsConfig = {
  readonly sql: ReadonlyArray<SqlMetricName>;
  readonly chart: ReadonlyArray<ChartMetricName>;
  readonly tool: ReadonlyArray<ToolMetricName>;
  readonly overall: ReadonlyArray<OverallMetricName>;
  readonly span: ReadonlyArray<SpanMetricName>;
  readonly trace: ReadonlyArray<TraceMetricName>;
  readonly session: ReadonlyArray<SessionMetricName>;
};

export const EMPTY_METRICS_CONFIG: EvaluationMetricsConfig = {
  sql: [],
  chart: [],
  tool: [],
  overall: [],
  span: [],
  trace: [],
  session: [],
};

export type EvaluationRunStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "stopped";

export const PASS_THRESHOLD = 0.75;

export type DatasetSourceType = "manual" | "synthetic" | "benchmark" | "red_team";

// ─── Domain Entities ──────────────────────────────────────────────────────────

export type Dataset = {
  readonly id: DatasetId;
  readonly projectId: string;
  readonly name: string;
  readonly description: string;
  readonly sourceType: DatasetSourceType;
  readonly sourceMetadata: Record<string, unknown>;
  readonly currentVersionId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
};

export type DatasetExample = {
  readonly id: DatasetExampleId;
  readonly datasetId: DatasetId;
  readonly versionId: string | null;
  readonly input: string;
  readonly output: unknown | null;
  readonly context: string | null;
  readonly goldenOutput: string;
  readonly metadata: Record<string, unknown>;
  readonly createdAt: Date;
};

// Captures the shell invocation that produced this run's outputs, for
// benchmarks that execute client-side (e.g. BirdBenchmark) rather than via a
// backend-called agentUrl. Lets a later "rerun these cases" request replay
// the same script scoped to specific example ids — see
// RerunEvaluationCasesUseCase.
export type EvaluationRunSourceCommand = {
  readonly command: string;
  readonly workingDirectory?: string;
  readonly timeoutMs?: number;
};

export type EvaluationRun = {
  readonly id: EvaluationRunId;
  readonly datasetId: DatasetId;
  readonly agentVersion: string;
  readonly agentUrl: string;
  readonly metrics: EvaluationMetricsConfig;
  readonly status: EvaluationRunStatus;
  readonly errorMessage: string | null;
  readonly createdAt: Date;
  readonly startedAt: Date | null;
  readonly completedAt: Date | null;
  readonly sourceCommand?: EvaluationRunSourceCommand | null;
};

export type MetricResult = {
  readonly metric: MetricName;
  readonly category: MetricCategory;
  readonly score: number; // 0-1
  readonly passed: boolean;
  readonly detail?: string; // human-readable explanation
  readonly level?: EvalMetricLevel;
  readonly component?: EvalMetricComponent;
  readonly kind?: EvalMetricKind;
  readonly value?: number | string | boolean;
  readonly unit?: EvalMetricUnit;
  readonly labels?: Record<string, string>;
  readonly details?: Record<string, MetricDetailValue>;
};

export function averageQualityScore(metrics: readonly MetricResult[]): number {
  const qualityMetrics = metrics.filter((metric) => metric.kind !== "measurement");
  if (qualityMetrics.length === 0) return 0;
  return (
    qualityMetrics.reduce((sum, metric) => sum + metric.score, 0) /
    qualityMetrics.length
  );
}

export type MetricDetailValue =
  | string
  | number
  | boolean
  | null
  | readonly MetricDetailValue[]
  | { readonly [key: string]: MetricDetailValue };

export type EvaluationResult = {
  readonly id: EvaluationResultId;
  readonly runId: EvaluationRunId;
  readonly exampleId: DatasetExampleId;
  readonly agentOutput: string;
  readonly metrics: MetricResult[];
  readonly metadata?: Record<string, unknown>;
  readonly createdAt: Date;
  readonly updatedAt?: Date;
};

// ─── Factories ────────────────────────────────────────────────────────────────

export type CreateDatasetParams = {
  projectId?: string;
  name: string;
  description?: string;
  sourceType?: DatasetSourceType;
  sourceMetadata?: Record<string, unknown>;
  currentVersionId?: string | null;
};

export function createDataset(params: CreateDatasetParams): Dataset {
  const now = new Date();
  return {
    id: newDatasetId(),
    projectId: params.projectId?.trim() || "default",
    name: params.name,
    description: params.description ?? "",
    sourceType: params.sourceType ?? "manual",
    sourceMetadata: params.sourceMetadata ?? {},
    currentVersionId: params.currentVersionId ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

export type CreateDatasetExampleParams = {
  datasetId: DatasetId;
  versionId?: string | null;
  input: string;
  output?: unknown | null;
  context?: string;
  goldenOutput: string;
  metadata?: Record<string, unknown>;
};

export function createDatasetExample(
  params: CreateDatasetExampleParams,
): DatasetExample {
  return {
    id: newDatasetExampleId(),
    datasetId: params.datasetId,
    versionId: params.versionId ?? null,
    input: params.input,
    output: params.output ?? null,
    context: params.context ?? null,
    goldenOutput: params.goldenOutput,
    metadata: params.metadata ?? {},
    createdAt: new Date(),
  };
}

export type CreateEvaluationRunParams = {
  datasetId: DatasetId;
  agentVersion: string;
  agentUrl: string;
  metrics: Partial<EvaluationMetricsConfig>;
  sourceCommand?: EvaluationRunSourceCommand;
};

export function createEvaluationRun(
  params: CreateEvaluationRunParams,
): EvaluationRun {
  return {
    id: newEvaluationRunId(),
    datasetId: params.datasetId,
    agentVersion: params.agentVersion,
    agentUrl: params.agentUrl,
    metrics: {
      sql: params.metrics.sql ?? [],
      chart: params.metrics.chart ?? [],
      tool: params.metrics.tool ?? [],
      overall: params.metrics.overall ?? [],
      span: params.metrics.span ?? [],
      trace: params.metrics.trace ?? [],
      session: params.metrics.session ?? [],
    },
    status: "pending",
    errorMessage: null,
    createdAt: new Date(),
    startedAt: null,
    completedAt: null,
    sourceCommand: params.sourceCommand ?? null,
  };
}

// ─── Shared helpers ───────────────────────────────────────────────────────────

function normalise(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i]![j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1]![j - 1]!
          : 1 + Math.min(dp[i - 1]![j]!, dp[i]![j - 1]!, dp[i - 1]![j - 1]!);
    }
  }
  return dp[m]![n]!;
}

function stringSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (typeof a === "object" && typeof b === "object") {
    const aKeys = Object.keys(a as object).sort();
    const bKeys = Object.keys(b as object).sort();
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((k) =>
      deepEqual(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
      ),
    );
  }
  return false;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "that",
  "this",
  "your",
  "you",
  "are",
  "was",
  "were",
  "will",
  "would",
  "should",
  "can",
  "could",
  "what",
  "when",
  "where",
  "which",
  "why",
  "how",
  "please",
  "show",
  "give",
  "make",
  "create",
  "about",
  "then",
  "than",
  "have",
  "has",
  "had",
  "use",
  "using",
  "table",
  "query",
  "data",
]);

function extractKeywords(text: string): string[] {
  return Array.from(
    new Set(
      normalise(text)
        .split(/\W+/)
        .map((token) => token.trim())
        .filter((token) => token.length >= 3 && !STOP_WORDS.has(token)),
    ),
  );
}

// ─── SQL metric computation ───────────────────────────────────────────────────

function normaliseSql(sql: string): string {
  return sql
    .trim()
    .replace(/--[^\n]*/g, "") // strip single-line comments
    .replace(/\/\*[\s\S]*?\*\//g, "") // strip block comments
    .trim()
    .replace(/;+\s*$/, "") // strip trailing semicolons
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s*=\s*/g, " = ")
    .trim();
}

export function computeSqlMetrics(
  goldenSql: string,
  agentSql: string,
  metrics: ReadonlyArray<SqlMetricName>,
): MetricResult[] {
  return metrics.map((metric): MetricResult => {
    switch (metric) {
      case "sql_exact_match": {
        const score = normalise(goldenSql) === normalise(agentSql) ? 1 : 0;
        return { metric, category: "sql", score, passed: score === 1 };
      }
      case "sql_normalized_match": {
        const score =
          normaliseSql(goldenSql) === normaliseSql(agentSql) ? 1 : 0;
        return { metric, category: "sql", score, passed: score === 1 };
      }
      case "sql_syntax_valid": {
        const validation = validateSqlSyntax(agentSql);
        return {
          metric,
          category: "sql",
          score: validation.valid ? 1 : 0,
          passed: validation.valid,
          detail: validation.valid
            ? `parsed as ${validation.dialect}`
            : "error" in validation
              ? validation.error
              : "SQL parsing failed",
        };
      }
      default:
        throw new Error(
          `SQL metric "${metric}" requires the resolved metric executor`,
        );
    }
  });
}

// ─── Chart metric computation ─────────────────────────────────────────────────

const CHART_TYPES = [
  "bar",
  "line",
  "pie",
  "donut",
  "scatter",
  "area",
  "histogram",
  "heatmap",
];

/**
 * Extract all numeric data values from an SVG.
 * Sources (in priority order):
 *  1. data-value / data-percent / data-count attributes
 *  2. Percentage text nodes: "45%", "45.3 %"
 *  3. Plain numbers inside <text> elements
 *  4. Arc sweep angles from pie/donut <path d="…"> (A command large-arc + sweep)
 */
function extractSvgDataValues(svg: string): number[] {
  const values: number[] = [];

  // 1. data-value / data-percent / data-count attributes
  const attrRe = /data-(?:value|percent|count)="([\d.]+)"/gi;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(svg)) !== null) {
    values.push(parseFloat(m[1]!));
  }

  if (values.length > 0) return values.sort((a, b) => a - b);

  // 2. Percentage strings inside text/tspan elements
  const pctRe = />(\s*[\d.]+\s*%\s*)</g;
  while ((m = pctRe.exec(svg)) !== null) {
    values.push(parseFloat(m[1]!));
  }

  if (values.length > 0) return values.sort((a, b) => a - b);

  // 3. Plain numbers inside <text> or <tspan>
  const textRe = /<(?:text|tspan)[^>]*>\s*([\d.]+)\s*<\/(?:text|tspan)>/gi;
  while ((m = textRe.exec(svg)) !== null) {
    const v = parseFloat(m[1]!);
    if (!isNaN(v)) values.push(v);
  }

  if (values.length > 0) return values.sort((a, b) => a - b);

  // 4. Arc sweep angles from pie/donut paths  (A rx ry x-rot large-arc sweep ex ey)
  const arcRe = /[Aa][^A-Za-z]+?[01]\s+([01])\s+([\d.-]+)\s+([\d.-]+)/g;
  while ((m = arcRe.exec(svg)) !== null) {
    // approximate angle from end-point; just collect ex values as a fingerprint
    const ex = parseFloat(m[2]!);
    if (!isNaN(ex)) values.push(Math.abs(ex));
  }

  return values.sort((a, b) => a - b);
}

/**
 * Extract non-numeric text labels from <text>/<tspan> elements (skip pure numbers & percentages).
 */
function extractSvgLabels(svg: string): string[] {
  const labels: string[] = [];
  const re = /<(?:text|tspan)[^>]*>([^<]+)<\/(?:text|tspan)>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg)) !== null) {
    const t = m[1]!.trim();
    if (t && !/^[\d.\s%]+$/.test(t)) labels.push(t.toLowerCase());
  }
  return labels.sort();
}

/** Mean absolute percentage difference between two sorted value arrays (0 = identical, 1 = completely different). */
function compareValueArrays(a: number[], b: number[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;

  // Align by length — pad shorter array with 0
  const len = Math.max(a.length, b.length);
  const pa = [...a, ...Array(len - a.length).fill(0)] as number[];
  const pb = [...b, ...Array(len - b.length).fill(0)] as number[];

  let diff = 0;
  for (let i = 0; i < len; i++) {
    const denom = Math.max(pa[i]!, pb[i]!, 1);
    diff += Math.abs(pa[i]! - pb[i]!) / denom;
  }
  return Math.max(0, 1 - diff / len);
}

function extractChartType(chart: string): string | null {
  const lower = chart.toLowerCase();
  try {
    const parsed = JSON.parse(chart) as { chartType?: unknown };
    if (typeof parsed.chartType === "string") {
      return parsed.chartType.toLowerCase();
    }
  } catch {
    // Fall through to text and SVG detection.
  }
  return (
    CHART_TYPES.find(
      (t) =>
        lower.includes(`chart-type="${t}"`) ||
        lower.includes(`data-type="${t}"`) ||
        lower.includes(`class="${t}"`) ||
        lower.includes(`"${t}"`) ||
        lower.includes(`${t} chart`),
    ) ?? null
  );
}

export function computeChartMetrics(
  goldenSvg: string,
  agentSvg: string,
  metrics: ReadonlyArray<ChartMetricName>,
): MetricResult[] {
  return metrics.map((metric): MetricResult => {
    switch (metric) {
      case "chart_svg_valid": {
        const passed = /<svg[\s>]/i.test(agentSvg) && /<\/svg>/i.test(agentSvg);
        return { metric, category: "chart", score: passed ? 1 : 0, passed };
      }
      case "chart_type_match": {
        const goldenType = extractChartType(goldenSvg);
        const agentType = extractChartType(agentSvg);
        const passed = goldenType !== null && goldenType === agentType;
        return {
          metric,
          category: "chart",
          score: passed ? 1 : 0,
          passed,
          detail: `golden: ${goldenType ?? "unknown"} | agent: ${agentType ?? "unknown"}`,
        };
      }
      case "chart_svg_similarity": {
        // 1. Data values match (50%) — percentages/numbers that encode the actual chart data
        const goldenValues = extractSvgDataValues(goldenSvg);
        const agentValues = extractSvgDataValues(agentSvg);
        const valueScore = compareValueArrays(goldenValues, agentValues);

        // 2. Label text match (30%) — category/column labels in <text> elements
        const goldenLabels = extractSvgLabels(goldenSvg);
        const agentLabels = extractSvgLabels(agentSvg);
        const allLabels = new Set([...goldenLabels, ...agentLabels]);
        const labelScore =
          allLabels.size === 0
            ? 1
            : [...allLabels].filter(
              (l) => goldenLabels.includes(l) && agentLabels.includes(l),
            ).length / allLabels.size;

        // 3. Data-element count match (20%) — same number of visual marks (slices/bars)
        const goldenMarks = (
          goldenSvg.match(/<(rect|circle|path|polygon)\b/gi) ?? []
        ).length;
        const agentMarks = (
          agentSvg.match(/<(rect|circle|path|polygon)\b/gi) ?? []
        ).length;
        const markScore =
          goldenMarks === 0 && agentMarks === 0
            ? 1
            : Math.min(goldenMarks, agentMarks) /
            Math.max(goldenMarks, agentMarks, 1);

        const score = valueScore * 0.5 + labelScore * 0.3 + markScore * 0.2;
        const passed = score >= PASS_THRESHOLD;

        const missingLabels = goldenLabels.filter(
          (l) => !agentLabels.includes(l),
        );
        const extraLabels = agentLabels.filter(
          (l) => !goldenLabels.includes(l),
        );

        const parts = [
          `values: golden=[${goldenValues.join(", ")}] agent=[${agentValues.join(", ")}] (${(valueScore * 100).toFixed(1)}%)`,
          `labels: ${(labelScore * 100).toFixed(1)}%${missingLabels.length ? ` | missing: ${missingLabels.join(", ")}` : ""}${extraLabels.length ? ` | extra: ${extraLabels.join(", ")}` : ""}`,
          `marks: golden=${goldenMarks} agent=${agentMarks}`,
          `combined: ${(score * 100).toFixed(1)}%`,
        ];

        return {
          metric,
          category: "chart",
          score,
          passed,
          detail: parts.join(" | "),
        };
      }
      case "chart_data_present": {
        try {
          const parsed = JSON.parse(agentSvg) as { data?: unknown };
          if (Array.isArray(parsed.data)) {
            const passed = parsed.data.length > 0;
            return {
              metric,
              category: "chart",
              score: passed ? 1 : 0,
              passed,
              detail: `${parsed.data.length} chart data row(s)`,
            };
          }
        } catch {
          // Fall through to SVG data-mark detection.
        }
        // At this point agentSvg is always a real SVG artifact (use-case ensures it).
        // Count elements that carry data: colored fills, meaningful paths, data lines.
        const DATA_TAG_RE =
          /<(rect|circle|ellipse|path|polyline|polygon)\b([^>]*?)(?:\s*\/?>)/gi;

        function fillColor(attrs: string): string {
          const s =
            /style\s*=\s*["'][^"']*\bfill\s*:\s*([^;}"'\s]+)/i.exec(
              attrs,
            )?.[1] ?? "";
          if (s) return s.toLowerCase();
          return (
            /\bfill\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? ""
          ).toLowerCase();
        }

        function hexBrightness(color: string): number | null {
          const c = color.replace(/\s/g, "");
          if (/^#[0-9a-f]{3}$/i.test(c))
            return (
              0.299 * parseInt(c[1]! + c[1]!, 16) +
              0.587 * parseInt(c[2]! + c[2]!, 16) +
              0.114 * parseInt(c[3]! + c[3]!, 16)
            );
          if (/^#[0-9a-f]{6}/i.test(c))
            return (
              0.299 * parseInt(c.slice(1, 3), 16) +
              0.587 * parseInt(c.slice(3, 5), 16) +
              0.114 * parseInt(c.slice(5, 7), 16)
            );
          const rgb = /^rgba?\((\d+),(\d+),(\d+)/i.exec(c);
          if (rgb)
            return 0.299 * +rgb[1]! + 0.587 * +rgb[2]! + 0.114 * +rgb[3]!;
          return null;
        }

        const NEAR_WHITE = new Set([
          "none",
          "transparent",
          "white",
          "whitesmoke",
        ]);

        let dataCount = 0;
        for (const m of agentSvg.matchAll(DATA_TAG_RE)) {
          const tag = m[1]!.toLowerCase();
          const attrs = m[2] ?? "";
          const fill = fillColor(attrs);

          if (NEAR_WHITE.has(fill)) continue;
          if (fill) {
            const b = hexBrightness(fill);
            if (b !== null && b > 210) continue; // near-white hex/rgb
          } else {
            // No fill — only count if it has a non-grey stroke (data line)
            const stroke = (
              /\bstroke\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? ""
            ).toLowerCase();
            if (
              !stroke ||
              (/^(none|#[0-9a-f]{3,6}|gr[ae]y|black|#[0-9a-f]{3})$/.test(
                stroke,
              ) &&
                (hexBrightness(stroke) ?? 0) < 80)
            )
              continue;
          }

          if (tag === "path" && !/\bd\s*=\s*["'][^"']{10,}["']/.test(attrs))
            continue;
          if (tag === "circle") {
            const r = parseFloat(
              /\br\s*=\s*["']?([\d.]+)/.exec(attrs)?.[1] ?? "0",
            );
            if (r < 2) continue;
          }
          if (tag === "rect") {
            const h = parseFloat(
              /\bheight\s*=\s*["']?([\d.]+)/.exec(attrs)?.[1] ?? "0",
            );
            const w = parseFloat(
              /\bwidth\s*=\s*["']?([\d.]+)/.exec(attrs)?.[1] ?? "0",
            );
            if (h < 1 && w < 1) continue; // zero-sized rect carries no data
            if (h < 0.5 || w < 0.5) continue; // collapsed on one axis = invisible bar
          }

          dataCount++;
        }

        return {
          metric,
          category: "chart",
          score: dataCount > 0 ? 1 : 0,
          passed: dataCount > 0,
          detail: `${dataCount} data element(s) found`,
        };
      }
    }
  });
}

// ─── Tool metric computation ──────────────────────────────────────────────────

export function computeToolMetrics(
  goldenOutput: string,
  agentOutput: string,
  metrics: ReadonlyArray<ToolMetricName>,
): MetricResult[] {
  return metrics.map((metric): MetricResult => {
    switch (metric) {
      case "tool_called": {
        // golden is the expected tool name; check it appears in agent output
        const toolName = normalise(goldenOutput);
        const passed = normalise(agentOutput).includes(toolName);
        return { metric, category: "tool", score: passed ? 1 : 0, passed };
      }
      case "tool_args_exact": {
        try {
          const goldenParsed = JSON.parse(goldenOutput) as unknown;
          const agentParsed = JSON.parse(agentOutput) as unknown;
          const passed = deepEqual(goldenParsed, agentParsed);
          return { metric, category: "tool", score: passed ? 1 : 0, passed };
        } catch {
          const score =
            normalise(goldenOutput) === normalise(agentOutput) ? 1 : 0;
          return { metric, category: "tool", score, passed: score === 1 };
        }
      }
      case "tool_args_similarity": {
        const score = stringSimilarity(
          normalise(goldenOutput),
          normalise(agentOutput),
        );
        return {
          metric,
          category: "tool",
          score,
          passed: score >= PASS_THRESHOLD,
        };
      }
      case "tool_sequence_correct": {
        try {
          const golden = JSON.parse(goldenOutput) as string[];
          const agent = JSON.parse(agentOutput) as string[];
          if (!Array.isArray(golden) || !Array.isArray(agent)) {
            return {
              metric,
              category: "tool",
              score: 0,
              passed: false,
              detail: "not a JSON array",
            };
          }
          const matched = golden.filter((v, i) => v === agent[i]).length;
          const score = matched / Math.max(golden.length, 1);
          return { metric, category: "tool", score, passed: score === 1 };
        } catch {
          return {
            metric,
            category: "tool",
            score: 0,
            passed: false,
            detail: "invalid JSON",
          };
        }
      }
    }
  });
}

// ─── Overall metric computation ───────────────────────────────────────────────

export function computeOverallMetrics(
  goldenOutput: string,
  agentOutput: string,
  metrics: ReadonlyArray<OverallMetricName>,
): MetricResult[] {
  const golden = normalise(goldenOutput);
  const actual = normalise(agentOutput);

  return metrics.map((metric): MetricResult => {
    switch (metric) {
      case "exact_match": {
        const score = golden === actual ? 1 : 0;
        return { metric, category: "overall", score, passed: score === 1 };
      }
      case "string_similarity": {
        const score = stringSimilarity(golden, actual);
        return {
          metric,
          category: "overall",
          score,
          passed: score >= PASS_THRESHOLD,
        };
      }
      case "pass_fail": {
        const sim = stringSimilarity(golden, actual);
        const passed = sim >= PASS_THRESHOLD;
        return { metric, category: "overall", score: passed ? 1 : 0, passed };
      }
      case "json_exact_match": {
        try {
          const passed = deepEqual(
            JSON.parse(goldenOutput) as unknown,
            JSON.parse(agentOutput) as unknown,
          );
          return { metric, category: "overall", score: passed ? 1 : 0, passed };
        } catch {
          return {
            metric,
            category: "overall",
            score: 0,
            passed: false,
            detail: "invalid JSON",
          };
        }
      }
      case "contains_match": {
        const passed = actual.includes(golden);
        return { metric, category: "overall", score: passed ? 1 : 0, passed };
      }
    }
  });
}

// ─── Span / trace / session metric computation ───────────────────────────────

function avgMetric(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((sum, n) => sum + n, 0) / nums.length;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function measurementMetric(
  metric: MetricName,
  category: Extract<MetricCategory, "span" | "trace" | "session">,
  value: number,
  unit: EvalMetricUnit,
  detail?: string,
): MetricResult {
  return {
    metric,
    category,
    level: category,
    component: category === "span" ? "code" : "system",
    kind: "measurement",
    score: 1,
    passed: true,
    value,
    unit,
    ...(detail ? { detail } : {}),
  };
}

function unsupportedJudgeMetric(
  metric: MetricName,
  category: Extract<MetricCategory, "span" | "trace" | "session">,
  component: EvalMetricComponent = "llm",
): MetricResult {
  return {
    metric,
    category,
    level: category,
    component,
    kind: "score",
    score: 0,
    passed: false,
    detail: "Metric requires LLM judge execution",
  };
}

function noEvidenceMetric(
  metric: MetricName,
  category: Extract<MetricCategory, "span" | "trace" | "session">,
): MetricResult {
  return {
    metric,
    category,
    level: category,
    component: "system",
    kind: "score",
    score: 0,
    passed: false,
    detail: "No execution evidence supplied",
  };
}

function tokenF1(expected: string, actual: string): number {
  const expectedTokens = extractKeywords(expected);
  const actualTokens = extractKeywords(actual);
  if (expectedTokens.length === 0) return actualTokens.length > 0 ? 1 : 0;
  if (actualTokens.length === 0) return 0;

  const actualCounts = new Map<string, number>();
  for (const token of actualTokens) {
    actualCounts.set(token, (actualCounts.get(token) ?? 0) + 1);
  }

  let overlap = 0;
  for (const token of expectedTokens) {
    const count = actualCounts.get(token) ?? 0;
    if (count <= 0) continue;
    overlap += 1;
    actualCounts.set(token, count - 1);
  }

  const precision = overlap / actualTokens.length;
  const recall = overlap / expectedTokens.length;
  if (precision + recall === 0) return 0;
  return (2 * precision * recall) / (precision + recall);
}

function expectedToolSpans(
  spans: ReadonlyArray<EvalSpanEvidence>,
): EvalSpanEvidence[] {
  return spans.filter((span) => Boolean(span.expectedToolName));
}

export function computeSpanMetrics(params: {
  spans: ReadonlyArray<EvalSpanEvidence>;
  metrics: ReadonlyArray<SpanMetricName>;
}): MetricResult[] {
  const { spans, metrics } = params;

  return metrics.map((metric): MetricResult => {
    if (spans.length === 0) return noEvidenceMetric(metric, "span");

    switch (metric) {
      case "execution_success_rate": {
        const successes = spans.filter((span) => !span.error).length;
        const score = successes / spans.length;
        return {
          metric,
          category: "span",
          level: "span",
          component: "code",
          kind: "score",
          score,
          passed: score >= PASS_THRESHOLD,
          value: score,
          unit: "ratio",
          detail: `${successes}/${spans.length} span(s) succeeded`,
        };
      }
      case "exception_rate": {
        const failures = spans.filter((span) => Boolean(span.error)).length;
        const value = failures / spans.length;
        const score = clamp01(1 - value);
        return {
          metric,
          category: "span",
          level: "span",
          component: "code",
          kind: "score",
          score,
          passed: score >= PASS_THRESHOLD,
          value,
          unit: "ratio",
          detail: `${failures}/${spans.length} span(s) errored`,
        };
      }
      case "latency_ms": {
        const values = spans
          .map((span) => optionalNumber(span.latencyMs))
          .filter((value): value is number => value !== null);
        if (values.length === 0) return noEvidenceMetric(metric, "span");
        return measurementMetric(
          metric,
          "span",
          Math.round(avgMetric(values)),
          "ms",
          `average across ${values.length} span(s)`,
        );
      }
      case "runtime_ms": {
        const values = spans
          .map((span) => optionalNumber(span.runtimeMs))
          .filter((value): value is number => value !== null);
        if (values.length === 0) return noEvidenceMetric(metric, "span");
        return measurementMetric(
          metric,
          "span",
          Math.round(avgMetric(values)),
          "ms",
          `average across ${values.length} span(s)`,
        );
      }
      case "retry_count": {
        const value = spans.reduce(
          (sum, span) => sum + Math.max(0, optionalNumber(span.retryCount) ?? 0),
          0,
        );
        return measurementMetric(metric, "span", value, "count");
      }
      case "tool_selection_accuracy": {
        const expected = expectedToolSpans(spans);
        if (expected.length === 0) {
          return noEvidenceMetric(metric, "span");
        }
        const matched = expected.filter(
          (span) => span.toolName === span.expectedToolName,
        ).length;
        const score = matched / expected.length;
        return {
          metric,
          category: "span",
          level: "span",
          component: "code",
          kind: "score",
          score,
          passed: score >= PASS_THRESHOLD,
          detail: `${matched}/${expected.length} expected tool selection(s) matched`,
        };
      }
      case "argument_correctness": {
        const expected = expectedToolSpans(spans).filter(
          (span) => span.expectedToolArguments !== undefined,
        );
        if (expected.length === 0) {
          return noEvidenceMetric(metric, "span");
        }
        const matched = expected.filter(
          (span) =>
            deepEqual(span.toolArguments, span.expectedToolArguments),
        ).length;
        const score = matched / expected.length;
        return {
          metric,
          category: "span",
          level: "span",
          component: "code",
          kind: "score",
          score,
          passed: score >= PASS_THRESHOLD,
          detail: `${matched}/${expected.length} expected tool argument set(s) matched`,
        };
      }
      case "faithfulness":
      case "relevance":
      case "instruction_adherence":
      case "reasoning_quality":
      case "context_precision":
      case "context_recall":
        return unsupportedJudgeMetric(metric, "span", "llm");
    }
  });
}

export function computeTraceMetrics(params: {
  goldenOutput: string;
  agentOutput: string;
  trace?: EvalTraceEvidence;
  metrics: ReadonlyArray<TraceMetricName>;
}): MetricResult[] {
  const { goldenOutput, agentOutput, trace, metrics } = params;
  const finalOutput = trace?.finalOutput ?? agentOutput;
  const expectedOutput = trace?.expectedOutput ?? goldenOutput;
  const spans = trace?.spans ?? [];

  return metrics.map((metric): MetricResult => {
    switch (metric) {
      case "exact_match": {
        const score = normalise(expectedOutput) === normalise(finalOutput) ? 1 : 0;
        return {
          metric,
          category: "trace",
          level: "trace",
          component: "system",
          kind: "score",
          score,
          passed: score === 1,
        };
      }
      case "soft_f1": {
        const score = tokenF1(expectedOutput, finalOutput);
        return {
          metric,
          category: "trace",
          level: "trace",
          component: "system",
          kind: "score",
          score,
          passed: score >= PASS_THRESHOLD,
        };
      }
      case "time_to_final_answer_ms": {
        const value = optionalNumber(trace?.totalLatencyMs);
        if (value === null) return noEvidenceMetric(metric, "trace");
        return measurementMetric(metric, "trace", Math.round(value), "ms");
      }
      case "cost_per_trace": {
        const value = optionalNumber(trace?.costUsd);
        if (value === null) return noEvidenceMetric(metric, "trace");
        return measurementMetric(metric, "trace", value, "usd");
      }
      case "failure_mode": {
        if (!trace) return noEvidenceMetric(metric, "trace");
        const value = trace?.failureMode?.trim() || "none";
        const passed = value === "none";
        return {
          metric,
          category: "trace",
          level: "trace",
          component: "system",
          kind: "classification",
          score: passed ? 1 : 0,
          passed,
          value,
          unit: "label",
        };
      }
      case "recovery_success": {
        const lastFailureIndex = spans.findLastIndex((span) => Boolean(span.error));
        const hadFailure =
          lastFailureIndex >= 0 ||
          Boolean(trace?.failureMode && trace.failureMode !== "none");
        if (!hadFailure) return noEvidenceMetric(metric, "trace");
        const recovered =
          spans.slice(lastFailureIndex + 1).some((span) => !span.error) &&
          finalOutput.trim().length > 0;
        return {
          metric,
          category: "trace",
          level: "trace",
          component: "system",
          kind: "score",
          score: recovered ? 1 : 0,
          passed: recovered,
          detail: hadFailure
            ? "recovery requires a successful span after the last failure and a final output"
            : "no failure evidence present",
        };
      }
      case "tool_efficiency": {
        const toolSpans = spans.filter((span) => span.toolName);
        if (toolSpans.length === 0) return noEvidenceMetric(metric, "trace");
        const failedTools = toolSpans.filter((span) => Boolean(span.error)).length;
        const retries = toolSpans.reduce(
          (sum, span) => sum + Math.max(0, optionalNumber(span.retryCount) ?? 0),
          0,
        );
        const score = clamp01(1 - failedTools / toolSpans.length - retries * 0.05);
        return {
          metric,
          category: "trace",
          level: "trace",
          component: "system",
          kind: "score",
          score,
          passed: score >= PASS_THRESHOLD,
          detail: `${toolSpans.length} tool span(s), ${failedTools} failure(s), ${retries} retry/retries`,
        };
      }
      case "agentic_planning_quality":
      case "goal_completion":
      case "trajectory_quality":
      case "answer_correctness":
      case "final_answer_faithfulness":
        return unsupportedJudgeMetric(metric, "trace", "llm");
    }
  });
}

export function computeSessionMetrics(params: {
  session?: EvalSessionEvidence;
  metrics: ReadonlyArray<SessionMetricName>;
}): MetricResult[] {
  const { session, metrics } = params;
  const traces = session?.traces ?? [];

  return metrics.map((metric): MetricResult => {
    if (!session) return noEvidenceMetric(metric, "session");

    switch (metric) {
      case "session_success": {
        if (session.completed === undefined && traces.length === 0) {
          return noEvidenceMetric(metric, "session");
        }
        const passed =
          session.completed !== false &&
          (traces.length > 0
            ? traces.every(
                (trace) =>
                  (trace.finalOutput ?? "").trim().length > 0 &&
                  (!trace.failureMode || trace.failureMode === "none"),
              )
            : session.completed === true);
        return {
          metric,
          category: "session",
          level: "session",
          component: "system",
          kind: "score",
          score: passed ? 1 : 0,
          passed,
        };
      }
      case "task_completion_rate": {
        if (traces.length === 0 && session.completed === undefined) {
          return noEvidenceMetric(metric, "session");
        }
        const completed = traces.length > 0
          ? traces.filter(
              (trace) =>
                (trace.finalOutput ?? "").trim().length > 0 &&
                (!trace.failureMode || trace.failureMode === "none"),
            ).length / traces.length
          : session.completed
            ? 1
            : 0;
        return {
          metric,
          category: "session",
          level: "session",
          component: "system",
          kind: "score",
          score: completed,
          passed: completed >= PASS_THRESHOLD,
          value: completed,
          unit: "ratio",
        };
      }
      case "cost_per_success": {
        const hasCostEvidence =
          optionalNumber(session.totalCostUsd) !== null ||
          traces.some((trace) => optionalNumber(trace.costUsd) !== null);
        if (!hasCostEvidence) return noEvidenceMetric(metric, "session");
        const totalCost =
          optionalNumber(session.totalCostUsd) ??
          traces.reduce(
            (sum, trace) => sum + (optionalNumber(trace.costUsd) ?? 0),
            0,
          );
        const successes = traces.filter(
          (trace) =>
            (trace.finalOutput ?? "").trim().length > 0 &&
            (!trace.failureMode || trace.failureMode === "none"),
        ).length;
        if (successes === 0) return noEvidenceMetric(metric, "session");
        const value = totalCost / successes;
        return measurementMetric(metric, "session", value, "usd");
      }
      case "user_correction_recovery": {
        const corrections = optionalNumber(session.userCorrections) ?? 0;
        if (corrections <= 0) return noEvidenceMetric(metric, "session");
        return unsupportedJudgeMetric(metric, "session", "llm");
      }
      case "session_satisfaction_proxy":
      case "consistency":
      case "context_retention":
        return unsupportedJudgeMetric(metric, "session", "llm");
    }
  });
}

// ─── Unified compute (all categories) ────────────────────────────────────────

export type ComputeAllMetricsParams = {
  goldenOutput: string;
  agentOutput: string;
  config: EvaluationMetricsConfig;
  trace?: EvalTraceEvidence;
  session?: EvalSessionEvidence;
};

export function computeAllMetrics(
  params: ComputeAllMetricsParams,
): MetricResult[] {
  const { goldenOutput, agentOutput, config } = params;
  return [
    ...computeSqlMetrics(goldenOutput, agentOutput, config.sql),
    ...computeChartMetrics(goldenOutput, agentOutput, config.chart),
    ...computeToolMetrics(goldenOutput, agentOutput, config.tool),
    ...computeOverallMetrics(goldenOutput, agentOutput, config.overall),
    ...computeSpanMetrics({
      spans: params.trace?.spans ?? [],
      metrics: config.span,
    }),
    ...computeTraceMetrics({
      goldenOutput,
      agentOutput,
      trace: params.trace,
      metrics: config.trace,
    }),
    ...computeSessionMetrics({
      session: params.session,
      metrics: config.session,
    }),
  ];
}

// ─── Legacy alias (keeps existing callers compiling) ─────────────────────────

/** @deprecated Use computeAllMetrics or the per-category functions instead. */
export function computeMetrics(
  goldenOutput: string,
  agentOutput: string,
  metrics: ReadonlyArray<OverallMetricName>,
): MetricResult[] {
  return computeOverallMetrics(goldenOutput, agentOutput, metrics);
}
