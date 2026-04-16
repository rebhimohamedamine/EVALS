import type {
  DatasetExample,
  EvaluationMetricsConfig,
} from "../domain/evaluation";

export type DatasetQualityIssueSeverity = "error" | "warning";

export type DatasetQualityIssue = {
  severity: DatasetQualityIssueSeverity;
  code:
    | "DATASET_TOO_SMALL"
    | "LOW_QWERY_RELEVANCE"
    | "LOW_SCORABLE_COVERAGE"
    | "NO_DATASOURCE_HINT";
  message: string;
};

export type DatasetQualityReport = {
  totalExamples: number;
  minExamplesRequired: number;
  relevantExamples: number;
  relevanceRatio: number;
  scorableExamples: number;
  scorableRatio: number;
  examplesWithDatasourceHint: number;
  datasourceCoverageRatio: number;
  issues: DatasetQualityIssue[];
  ok: boolean;
};

type DatasetQualityConfig = {
  minExamples: number;
  minRelevanceRatio: number;
  minScorableRatio: number;
  requireDatasourceHint: boolean;
};

type ParsedInput = {
  prompt: string;
  datasources: string[];
};

const DEFAULT_MIN_EXAMPLES = 6;
const DEFAULT_MIN_RELEVANCE_RATIO = 0;
const DEFAULT_MIN_SCORABLE_RATIO = 0.8;

const QWERY_KEYWORDS = [
  "sql",
  "query",
  "table",
  "schema",
  "database",
  "datasource",
  "join",
  "select",
  "group by",
  "aggregate",
  "filter",
  "chart",
  "graph",
  "plot",
  "visual",
  "revenue",
  "sales",
  "trend",
  "metric",
];

function clamp01(n: number): number {
  if (Number.isNaN(n) || !Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

function parseEnvNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseEnvBoolean(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = raw.trim().toLowerCase();
  if (value === "1" || value === "true" || value === "yes") return true;
  if (value === "0" || value === "false" || value === "no") return false;
  return fallback;
}

function qualityConfigFromEnv(): DatasetQualityConfig {
  return {
    minExamples: Math.max(
      1,
      Math.floor(
        parseEnvNumber("EVAL_MIN_DATASET_EXAMPLES", DEFAULT_MIN_EXAMPLES),
      ),
    ),
    minRelevanceRatio: clamp01(
      parseEnvNumber(
        "EVAL_MIN_QWERY_RELEVANCE_RATIO",
        DEFAULT_MIN_RELEVANCE_RATIO,
      ),
    ),
    minScorableRatio: clamp01(
      parseEnvNumber("EVAL_MIN_SCORABLE_RATIO", DEFAULT_MIN_SCORABLE_RATIO),
    ),
    requireDatasourceHint: parseEnvBoolean(
      "EVAL_REQUIRE_DATASET_DATASOURCE_HINT",
      false,
    ),
  };
}

function normaliseText(value: string): string {
  return (typeof value === "string" ? value : "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function parseInput(input: unknown): ParsedInput {
  const rawInput = typeof input === "string" ? input : "";
  const trimmed = rawInput.trim();
  if (!trimmed) return { prompt: "", datasources: [] };
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") {
      return { prompt: trimmed, datasources: [] };
    }
    const prompt =
      typeof parsed["prompt"] === "string"
        ? parsed["prompt"]
        : typeof parsed["message"] === "string"
          ? parsed["message"]
          : trimmed;

    const datasourceField = parsed["datasources"];
    const datasources: string[] = Array.isArray(datasourceField)
      ? datasourceField
          .map((v) => (typeof v === "string" ? v.trim() : ""))
          .filter(Boolean)
      : typeof datasourceField === "string"
        ? datasourceField
            .split(/[,\n]/g)
            .map((v) => v.trim())
            .filter(Boolean)
        : [];

    return { prompt, datasources };
  } catch {
    return { prompt: trimmed, datasources: [] };
  }
}

function hasSqlSignal(text: string): boolean {
  return /\b(select|from|where|join|group by|order by|with)\b/i.test(text);
}

function hasChartSignal(text: string): boolean {
  return /\b(chart|graph|plot|bar|line|pie|donut|histogram|svg)\b/i.test(text);
}

function hasToolSignal(text: string): boolean {
  return /\b(getschema|runquery|tool|function call)\b/i.test(text);
}

function hasQweryKeyword(text: string): boolean {
  const normalized = normaliseText(text);
  return QWERY_KEYWORDS.some((kw) => normalized.includes(kw));
}

function goldenIsScorable(goldenOutput: string): boolean {
  const trimmed = goldenOutput.trim();
  if (!trimmed) return false;
  if (trimmed === "{}" || trimmed === "[]") return false;
  return true;
}

function exampleLooksRelevant(example: DatasetExample): {
  relevant: boolean;
  hasDatasourceHint: boolean;
  scorable: boolean;
} {
  const parsed = parseInput((example as { input?: unknown }).input);
  const prompt = parsed.prompt;
  const goldenCandidate =
    (example as { groundTruth?: unknown }).groundTruth ??
    (example as { goldenOutput?: unknown }).goldenOutput ??
    "";
  const golden = typeof goldenCandidate === "string" ? goldenCandidate : String(goldenCandidate);

  const promptRelevant = hasQweryKeyword(prompt);
  const goldenRelevant =
    hasQweryKeyword(golden) || hasSqlSignal(golden) || hasChartSignal(golden) || hasToolSignal(golden);

  const hasDatasourceHint =
    parsed.datasources.length > 0 ||
    /\b(datasource|database|db|table)\b/i.test(prompt) ||
    typeof example.metadata["datasourceId"] === "string";

  return {
    relevant: promptRelevant || goldenRelevant,
    hasDatasourceHint,
    scorable: goldenIsScorable(golden),
  };
}

function metricsNeedDatasource(metrics: Partial<EvaluationMetricsConfig>): boolean {
  return (metrics.sql?.length ?? 0) > 0 || (metrics.tool?.length ?? 0) > 0;
}

export function assessDatasetQuality(
  examples: ReadonlyArray<DatasetExample>,
  metrics: Partial<EvaluationMetricsConfig>,
): DatasetQualityReport {
  const cfg = qualityConfigFromEnv();

  const total = examples.length;
  let relevantCount = 0;
  let scorableCount = 0;
  let datasourceCount = 0;

  for (const example of examples) {
    const sig = exampleLooksRelevant(example);
    if (sig.relevant) relevantCount++;
    if (sig.scorable) scorableCount++;
    if (sig.hasDatasourceHint) datasourceCount++;
  }

  const relevanceRatio = total > 0 ? relevantCount / total : 0;
  const scorableRatio = total > 0 ? scorableCount / total : 0;
  const datasourceCoverageRatio = total > 0 ? datasourceCount / total : 0;

  const issues: DatasetQualityIssue[] = [];

  if (total < cfg.minExamples) {
    issues.push({
      severity: "error",
      code: "DATASET_TOO_SMALL",
      message: `Dataset has ${total} examples. Minimum required is ${cfg.minExamples}.`,
    });
  }

  if (relevanceRatio < cfg.minRelevanceRatio) {
    issues.push({
      severity: "error",
      code: "LOW_QWERY_RELEVANCE",
      message: `Only ${Math.round(relevanceRatio * 100)}% of examples look relevant to Qwery utilities (SQL/chart/tool). Required: ${Math.round(cfg.minRelevanceRatio * 100)}%.`,
    });
  }

  if (scorableRatio < cfg.minScorableRatio) {
    issues.push({
      severity: "error",
      code: "LOW_SCORABLE_COVERAGE",
      message: `Only ${Math.round(scorableRatio * 100)}% of examples have meaningful golden outputs. Required: ${Math.round(cfg.minScorableRatio * 100)}%.`,
    });
  }

  if (metricsNeedDatasource(metrics) && datasourceCoverageRatio === 0) {
    issues.push({
      severity: cfg.requireDatasourceHint ? "error" : "warning",
      code: "NO_DATASOURCE_HINT",
      message:
        "No datasource hints found in dataset examples while SQL/tool metrics are enabled. Add datasource references in inputs or set EVAL_DATASOURCE_ID for script-based evals.",
    });
  }

  return {
    totalExamples: total,
    minExamplesRequired: cfg.minExamples,
    relevantExamples: relevantCount,
    relevanceRatio: Math.round(relevanceRatio * 1000) / 1000,
    scorableExamples: scorableCount,
    scorableRatio: Math.round(scorableRatio * 1000) / 1000,
    examplesWithDatasourceHint: datasourceCount,
    datasourceCoverageRatio: Math.round(datasourceCoverageRatio * 1000) / 1000,
    issues,
    ok: issues.every((issue) => issue.severity !== "error"),
  };
}
