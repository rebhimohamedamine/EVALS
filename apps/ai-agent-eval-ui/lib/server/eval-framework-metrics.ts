import "server-only";

import { existsSync, promises as fs } from "node:fs";
import path from "node:path";

import { DashboardMetricItem } from "@/types/observability";

const EVAL_FRAMEWORK_MARKER = path.join(
  "apps",
  "ai-agent-eval",
  "src",
  "domain",
  "evaluation.ts",
);

function findMonorepoRoot(startDir: string) {
  let dir = startDir;
  for (let i = 0; i < 8; i++) {
    if (existsSync(path.join(dir, EVAL_FRAMEWORK_MARKER))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return null;
}

const METRIC_ARRAY_DEFINITIONS = [
  { constName: "SQL_METRICS", level: "SQL", defaultType: "Code", tags: ["sql"] },
  { constName: "CHART_METRICS", level: "Chart", defaultType: "Code", tags: ["chart"] },
  { constName: "TOOL_METRICS", level: "Tool", defaultType: "Code", tags: ["tool"] },
  { constName: "OVERALL_METRICS", level: "Overall", defaultType: "Code", tags: ["overall"] },
  { constName: "SPAN_METRICS", level: "Span", defaultType: "System", tags: ["span"] },
  { constName: "TRACE_METRICS", level: "Trace", defaultType: "System", tags: ["trace"] },
  { constName: "SESSION_METRICS", level: "Session", defaultType: "System", tags: ["session"] },
] as const;

const INTERACTION_RUBRICS = [
  { key: "code_help", promptConstant: "JUDGE_SYSTEM_MESSAGE" },
  { key: "doc_search", promptConstant: "JUDGE_SYSTEM_MESSAGE" },
  { key: "summary", promptConstant: "JUDGE_SYSTEM_MESSAGE" },
  { key: "graph_generation", promptConstant: "JUDGE_SYSTEM_MESSAGE" },
] as const;

const COMPOSITE_RUBRICS = [
  { constName: "SPAN_METRICS_RUBRIC", promptConstant: "LLM_JUDGE_SYSTEM_PROMPT" },
  { constName: "TRACE_METRICS_RUBRIC", promptConstant: "LLM_JUDGE_SYSTEM_PROMPT" },
  { constName: "SESSION_METRICS_RUBRIC", promptConstant: "LLM_JUDGE_SYSTEM_PROMPT" },
] as const;

const METRIC_CRITERIA_CONSTANTS: Record<string, string> = {
  faithfulness: "FAITHFULNESS_CRITERIA",
  relevance: "RELEVANCE_CRITERIA",
  instruction_adherence: "INSTRUCTION_ADHERENCE_CRITERIA",
  reasoning_quality: "REASONING_QUALITY_CRITERIA",
  context_precision: "CONTEXT_PRECISION_CRITERIA",
  context_recall: "CONTEXT_RECALL_CRITERIA",
  context_retention: "CONTEXT_RETENTION_CRITERIA",
  session_satisfaction_proxy: "SESSION_SATISFACTION_CRITERIA",
  user_correction_recovery: "CORRECTION_RECOVERY_CRITERIA",
  consistency: "CONSISTENCY_CRITERIA",
  agentic_planning_quality: "PLANNING_QUALITY_CRITERIA",
  goal_completion: "GOAL_COMPLETION_CRITERIA",
  trajectory_quality: "TRAJECTORY_QUALITY_CRITERIA",
  answer_correctness: "ANSWER_CORRECTNESS_CRITERIA",
  final_answer_faithfulness: "FINAL_ANSWER_FAITHFULNESS_CRITERIA",
};

type RubricInfo = {
  id: string;
  version: string;
  taskType: string;
  metrics: string[];
  promptSystem: string | null;
  runtimeInputs: string[];
};

type EvalFrameworkFiles = {
  evaluationSource: string;
  rubricSource: string;
  evaluationPath: string;
  rubricPath: string;
};

type MetricDraft = {
  id: string;
  name: string;
  description: string;
  type: string;
  level: string;
  tags: string[];
  prompt: string | null;
  rubric: string | null;
  updatedAt: string | null;
  requiredInputs: string[];
  scoringMethod: string;
};

const RUNTIME_INPUTS_BY_TASK_TYPE: Record<string, string[]> = {
  code_help: ["User message", "Assistant answer", "Up to 5 tool calls"],
  doc_search: ["User message", "Assistant answer"],
  summary: ["User message", "Assistant summary", "Source text snippet"],
  graph_generation: ["User message", "Assistant graph output"],
  span_evaluation: [
    "User message",
    "Assistant output",
    "Expected output",
    "Tool calls and errors",
    "Context used",
    "Schema",
  ],
  trace_evaluation: [
    "User message",
    "Assistant output",
    "Expected output",
    "Failure mode",
    "Tool call sequence",
    "Reasoning chain",
    "Execution steps",
  ],
  session_evaluation: [
    "Conversation history",
    "Prior corrections",
    "Trace outputs",
    "Failures",
    "Span and tool evidence",
  ],
};

const REQUIRED_INPUTS_BY_METRIC: Record<string, string[]> = {
  sql_exact_match: ["Predicted SQL", "Golden SQL"],
  sql_normalized_match: ["Predicted SQL", "Golden SQL"],
  sql_syntax_valid: ["Predicted SQL"],
  sql_execution_valid: ["Predicted SQL", "Datasource path"],
  execution_accuracy: ["Predicted SQL", "Golden SQL", "Datasource path"],
  chart_svg_valid: ["Generated chart or SVG"],
  chart_type_match: ["Generated chart", "Golden chart"],
  chart_svg_similarity: ["Generated SVG", "Golden SVG"],
  chart_data_present: ["Generated chart or SVG"],
  tool_called: ["Observed tool calls", "Expected tool"],
  tool_args_exact: ["Observed tool arguments", "Expected arguments"],
  tool_args_similarity: ["Observed tool arguments", "Expected arguments"],
  tool_sequence_correct: ["Observed tool sequence", "Expected sequence"],
};

function getEvalFrameworkRoot() {
  const configured =
    process.env.EVALS_FRAMEWORK_ROOT?.trim() ||
    process.env.QWERY_EVAL_FRAMEWORK_ROOT?.trim();
  if (configured) {
    return configured;
  }

  const discovered = findMonorepoRoot(process.cwd());
  if (discovered) {
    return discovered;
  }

  throw new Error(
    "Could not locate the evals monorepo root (missing apps/ai-agent-eval/src/domain/evaluation.ts). Set EVALS_FRAMEWORK_ROOT.",
  );
}

async function readEvalFrameworkFiles(): Promise<EvalFrameworkFiles> {
  const root = getEvalFrameworkRoot();
  const evaluationPath = path.join(root, "apps", "ai-agent-eval", "src", "domain", "evaluation.ts");
  const rubricPath = path.join(root, "apps", "ai-agent-eval", "src", "rubrics", "index.ts");
  const [evaluationSource, rubricSource] = await Promise.all([
    fs.readFile(evaluationPath, "utf8"),
    fs.readFile(rubricPath, "utf8"),
  ]);

  return {
    evaluationSource,
    rubricSource,
    evaluationPath,
    rubricPath,
  };
}

function titleCaseMetricName(metricName: string) {
  return metricName
    .split(/[_-]+/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function metricDescription(metricName: string, level: string, type: string) {
  if (type === "LLM") {
    return `${titleCaseMetricName(metricName)} is judged by the eval framework rubric for ${level.toLowerCase()} evaluation.`;
  }

  return `${titleCaseMetricName(metricName)} is computed directly by the eval framework as a ${level.toLowerCase()} metric.`;
}

function uniqueStrings(values: string[]) {
  return Array.from(new Set(values.filter((value) => value.trim().length > 0)));
}

function extractTemplateLiteral(source: string, constantName: string) {
  const regex = new RegExp(`const\\s+${constantName}\\s*=\\s*\`([\\s\\S]*?)\`;`);
  const match = regex.exec(source);
  return match?.[1]?.trim() ?? null;
}

function extractStringArray(source: string, constantName: string) {
  const regex = new RegExp(`export const\\s+${constantName}[\\s\\S]*?=\\s*\\[([\\s\\S]*?)\\];`);
  const match = regex.exec(source);
  if (!match) {
    return [];
  }

  return Array.from(match[1].matchAll(/"([^"]+)"/g)).map((entry) => entry[1]);
}

function extractMetricsFromBlock(block: string) {
  return Array.from(block.matchAll(/name:\s*"([^"]+)"/g)).map((entry) => entry[1]);
}

function extractInteractionRubric(source: string, rubricKey: string, promptSystem: string | null): RubricInfo | null {
  const regex = new RegExp(
    `${rubricKey}:\\s*\\{[\\s\\S]*?id:\\s*"([^"]+)"[\\s\\S]*?version:\\s*"([^"]+)"[\\s\\S]*?taskType:\\s*"([^"]+)"[\\s\\S]*?metrics:\\s*\\[([\\s\\S]*?)\\][\\s\\S]*?buildPrompt:`,
  );
  const match = regex.exec(source);
  if (!match) {
    return null;
  }

  return {
    id: match[1],
    version: match[2],
    taskType: match[3],
    metrics: extractMetricsFromBlock(match[4]),
    promptSystem,
    runtimeInputs: RUNTIME_INPUTS_BY_TASK_TYPE[match[3]] ?? [],
  };
}

function extractCompositeRubric(source: string, constName: string, promptSystem: string | null): RubricInfo | null {
  const regex = new RegExp(
    `export const\\s+${constName}[\\s\\S]*?id:\\s*"([^"]+)"[\\s\\S]*?version:\\s*"([^"]+)"[\\s\\S]*?taskType:\\s*"([^"]+)"[\\s\\S]*?metrics:\\s*\\[([\\s\\S]*?)\\][\\s\\S]*?buildPrompt:`,
  );
  const match = regex.exec(source);
  if (!match) {
    return null;
  }

  return {
    id: match[1],
    version: match[2],
    taskType: match[3],
    metrics: extractMetricsFromBlock(match[4]),
    promptSystem,
    runtimeInputs: RUNTIME_INPUTS_BY_TASK_TYPE[match[3]] ?? [],
  };
}

function buildPromptText(metricName: string, rubrics: RubricInfo[], rubricSource: string) {
  if (rubrics.length === 0) {
    return null;
  }

  const criteriaConstant = METRIC_CRITERIA_CONSTANTS[metricName];
  if (criteriaConstant) {
    const criteria = extractTemplateLiteral(rubricSource, criteriaConstant);
    if (criteria) {
      return criteria;
    }
  }

  return "This metric uses the shared judge instructions for its rubric. The final prompt is assembled from runtime evidence rather than saved as a static metric prompt.";
}

function buildRubricText(metricName: string, rubrics: RubricInfo[], rubricSource: string) {
  if (rubrics.length === 0) {
    return "Computed directly in the eval framework code. No LLM rubric is used for this metric.";
  }

  const rubricSummaries = rubrics.map((rubric) =>
    [
      `Rubric ID: ${rubric.id}`,
      `Version: ${rubric.version}`,
      `Task type: ${rubric.taskType}`,
      `Metrics in rubric: ${rubric.metrics.join(", ")}`,
    ].join("\n"),
  );

  const criteriaConstant = METRIC_CRITERIA_CONSTANTS[metricName];
  const criteria = criteriaConstant ? extractTemplateLiteral(rubricSource, criteriaConstant) : null;

  return [rubricSummaries.join("\n\n"), criteria ? `Criteria:\n${criteria}` : null]
    .filter((value): value is string => Boolean(value && value.trim().length > 0))
    .join("\n\n");
}

function requiredInputs(metricName: string, level: string, rubrics: RubricInfo[]) {
  const explicit = REQUIRED_INPUTS_BY_METRIC[metricName];
  if (explicit) return explicit;
  if (rubrics.length > 0) {
    return uniqueStrings(rubrics.flatMap((rubric) => rubric.runtimeInputs));
  }
  if (level === "Session") return ["Session evidence"];
  if (level === "Trace") return ["Trace evidence"];
  if (level === "Span") return ["Span evidence"];
  return ["Agent output", "Golden output or expected behavior"];
}

function scoringMethod(metricName: string, type: string, rubrics: RubricInfo[]) {
  if (type === "LLM") {
    const rubricIds = uniqueStrings(rubrics.map((rubric) => `${rubric.id} v${rubric.version}`));
    return `LLM judge scores the metric from 0.0 to 1.0 using ${rubricIds.join(", ")}.`;
  }
  if (metricName === "execution_accuracy") {
    return "Executes predicted and golden read-only SQL, normalizes their result sets, then compares rows.";
  }
  if (metricName === "sql_execution_valid") {
    return "Executes the predicted read-only SQL against the configured datasource; successful execution scores 1.";
  }
  return "Computed deterministically by the evaluation engine from the available artifacts and evidence.";
}

async function getUpdatedAt(paths: string[]) {
  const stats = await Promise.all(paths.map((filePath) => fs.stat(filePath)));
  const latestMs = Math.max(...stats.map((stat) => stat.mtimeMs));
  return new Date(latestMs).toISOString();
}

async function buildMetricCatalog(): Promise<DashboardMetricItem[]> {
  const files = await readEvalFrameworkFiles();
  const rubricPromptConstants = new Map<string, string | null>();

  rubricPromptConstants.set("JUDGE_SYSTEM_MESSAGE", extractTemplateLiteral(files.rubricSource, "JUDGE_SYSTEM_MESSAGE"));
  rubricPromptConstants.set(
    "LLM_JUDGE_SYSTEM_PROMPT",
    extractTemplateLiteral(files.rubricSource, "LLM_JUDGE_SYSTEM_PROMPT"),
  );

  const rubrics: RubricInfo[] = [
    ...INTERACTION_RUBRICS.map((rubric) =>
      extractInteractionRubric(
        files.rubricSource,
        rubric.key,
        rubricPromptConstants.get(rubric.promptConstant) ?? null,
      ),
    ),
    ...COMPOSITE_RUBRICS.map((rubric) =>
      extractCompositeRubric(
        files.rubricSource,
        rubric.constName,
        rubricPromptConstants.get(rubric.promptConstant) ?? null,
      ),
    ),
  ].filter((rubric): rubric is RubricInfo => rubric !== null);

  const rubricsByMetric = new Map<string, RubricInfo[]>();
  for (const rubric of rubrics) {
    for (const metricName of rubric.metrics) {
      const existing = rubricsByMetric.get(metricName) ?? [];
      existing.push(rubric);
      rubricsByMetric.set(metricName, existing);
    }
  }

  const updatedAt = await getUpdatedAt([files.evaluationPath, files.rubricPath]);
  const drafts = new Map<string, MetricDraft>();

  for (const definition of METRIC_ARRAY_DEFINITIONS) {
    const metricNames = extractStringArray(files.evaluationSource, definition.constName);

    for (const metricName of metricNames) {
      const relatedRubrics = rubricsByMetric.get(metricName) ?? [];
      const type = relatedRubrics.length > 0 ? "LLM" : definition.defaultType;
      const rubricTaskTypes = relatedRubrics.map((rubric) => rubric.taskType);

      drafts.set(metricName, {
        id: metricName,
        name: titleCaseMetricName(metricName),
        description: metricDescription(metricName, definition.level, type),
        type,
        level: definition.level,
        tags: uniqueStrings([...definition.tags, ...rubricTaskTypes]),
        prompt: buildPromptText(metricName, relatedRubrics, files.rubricSource),
        rubric: buildRubricText(metricName, relatedRubrics, files.rubricSource),
        updatedAt,
        requiredInputs: requiredInputs(metricName, definition.level, relatedRubrics),
        scoringMethod: scoringMethod(metricName, type, relatedRubrics),
      });
    }
  }

  for (const rubric of rubrics) {
    for (const metricName of rubric.metrics) {
      if (drafts.has(metricName)) {
        continue;
      }

      const relatedRubrics = rubricsByMetric.get(metricName) ?? [rubric];
      drafts.set(metricName, {
        id: metricName,
        name: titleCaseMetricName(metricName),
        description: metricDescription(metricName, rubric.taskType.replace(/_/g, " "), "LLM"),
        type: "LLM",
        level: rubric.taskType.replace(/_/g, " "),
        tags: uniqueStrings(["rubric", ...relatedRubrics.map((entry) => entry.taskType)]),
        prompt: buildPromptText(metricName, relatedRubrics, files.rubricSource),
        rubric: buildRubricText(metricName, relatedRubrics, files.rubricSource),
        updatedAt,
        requiredInputs: requiredInputs(metricName, rubric.taskType, relatedRubrics),
        scoringMethod: scoringMethod(metricName, "LLM", relatedRubrics),
      });
    }
  }

  return Array.from(drafts.values())
    .map<DashboardMetricItem>((draft) => ({
      id: draft.id,
      name: draft.name,
      description: draft.description,
      type: draft.type,
      level: draft.level,
      tags: draft.tags,
      projectCount: null,
      owner: "Eval Framework",
      ownerInitials: "EF",
      updatedAt: draft.updatedAt,
      prompt: draft.prompt,
      rubric: draft.rubric,
      model: draft.type === "LLM" ? "Judge LLM" : null,
      judgeCount: draft.type === "LLM" ? 1 : null,
      stepByStepReasoning: draft.type === "LLM" ? true : null,
      definitionSource:
        draft.type === "LLM"
          ? "apps/ai-agent-eval/src/rubrics/index.ts"
          : draft.id.startsWith("bird_")
            ? "apps/ai-agent-eval/src/application/bird-metric-scorer.ts"
            : "apps/ai-agent-eval/src/domain/evaluation.ts and application/metric-router.ts",
      selectionStorage:
        "Evaluator node config.metrics in data/pipelines/pipelines.json; copied to eval_runs.metrics when an evaluation starts.",
      requiredInputs: draft.requiredInputs,
      scoringMethod: draft.scoringMethod,
      passCondition: draft.type === "System" && /(_ms|count|cost|mode)$/i.test(draft.id)
        ? "Reported as a measurement or classification."
        : "Score passes when it is at least 0.8.",
      rubricId: rubricsByMetric.get(draft.id)?.[0]?.id ?? null,
      rubricVersion: rubricsByMetric.get(draft.id)?.[0]?.version ?? null,
      runtimeInputs: uniqueStrings(
        (rubricsByMetric.get(draft.id) ?? []).flatMap((rubric) => rubric.runtimeInputs),
      ),
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export async function loadEvalFrameworkMetrics() {
  return buildMetricCatalog();
}

export async function loadEvalFrameworkMetricById(metricId: string) {
  const metrics = await buildMetricCatalog();
  return metrics.find((metric) => metric.id === metricId || metric.name === metricId) ?? null;
}
