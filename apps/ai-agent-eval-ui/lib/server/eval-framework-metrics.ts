import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { DashboardMetricItem } from "@/types/observability";

const DEFAULT_EVAL_FRAMEWORK_ROOT = "C:\\Users\\Ahmed\\test\\qwery-eval";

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
  tool_selection_accuracy: "TOOL_SELECTION_CRITERIA",
  argument_correctness: "ARGUMENT_CORRECTNESS_CRITERIA",
  hallucination_rate: "HALLUCINATION_CRITERIA",
  reasoning_quality: "REASONING_QUALITY_CRITERIA",
  context_precision: "CONTEXT_PRECISION_CRITERIA",
  context_recall: "CONTEXT_RECALL_CRITERIA",
  context_retention: "CONTEXT_RETENTION_CRITERIA",
  session_satisfaction_proxy: "SESSION_SATISFACTION_CRITERIA",
  user_correction_recovery: "CORRECTION_RECOVERY_CRITERIA",
  consistency: "CONSISTENCY_CRITERIA",
  agentic_planning_quality: "PLANNING_QUALITY_CRITERIA",
};

type RubricInfo = {
  id: string;
  version: string;
  taskType: string;
  metrics: string[];
  promptSystem: string | null;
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
};

function getEvalFrameworkRoot() {
  const configured = process.env.QWERY_EVAL_FRAMEWORK_ROOT?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_EVAL_FRAMEWORK_ROOT;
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
  const regex = new RegExp(`const\\s+${constantName}\\s*=\\s*\\\`([\\\\s\\\\S]*?)\\\`;`);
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
  };
}

function buildPromptText(metricName: string, rubrics: RubricInfo[], rubricSource: string) {
  if (rubrics.length === 0) {
    return null;
  }

  const promptSections: string[] = [];
  const systemPrompt = rubrics.find((rubric) => rubric.promptSystem)?.promptSystem ?? null;
  if (systemPrompt) {
    promptSections.push(systemPrompt);
  }

  const criteriaConstant = METRIC_CRITERIA_CONSTANTS[metricName];
  if (criteriaConstant) {
    const criteria = extractTemplateLiteral(rubricSource, criteriaConstant);
    if (criteria) {
      promptSections.push(criteria);
    }
  }

  promptSections.push(
    `Metric name: ${metricName}`,
    `Rubric task types: ${uniqueStrings(rubrics.map((rubric) => rubric.taskType)).join(", ")}`,
    "The eval framework builds the user-facing prompt dynamically from trace, span, session, or interaction evidence.",
  );

  return promptSections.join("\n\n").trim();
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
