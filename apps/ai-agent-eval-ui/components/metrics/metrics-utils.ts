import type { LucideIcon } from "lucide-react";
import {
  AlertTriangle,
  Layers,
  ListOrdered,
  MessageCircle,
  MessageSquare,
  Route,
  Target,
} from "lucide-react";

import { DashboardMetricItem } from "@/types/observability";

export function formatMetricListDate(value: string | null) {
  if (!value) {
    return "—";
  }

  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return value;
  }

  return new Date(timestamp).toLocaleDateString("en-US", {
    month: "numeric",
    day: "numeric",
    year: "2-digit",
  });
}

export function formatMetricDetailDate(value: string | null) {
  if (!value) {
    return "Not available";
  }

  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return value;
  }

  return new Date(timestamp).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatRelativeTime(value: string | null) {
  if (!value) {
    return "Unknown";
  }

  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return value;
  }

  const diffMs = Date.now() - timestamp;
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "1 day ago";
  if (diffDays < 30) return `${diffDays} days ago`;
  if (diffDays < 365) return `${Math.floor(diffDays / 30)} months ago`;
  return `${Math.floor(diffDays / 365)} years ago`;
}

const EVIDENCE_ICON_ENTRIES: Array<{ match: RegExp; icon: LucideIcon }> = [
  { match: /user message/i, icon: MessageCircle },
  { match: /assistant (output|answer|summary|graph)/i, icon: MessageSquare },
  { match: /expected output/i, icon: Target },
  { match: /failure mode/i, icon: AlertTriangle },
  { match: /tool call sequence|tool calls/i, icon: ListOrdered },
  { match: /reasoning chain|reasoning/i, icon: Route },
  { match: /execution steps|span evidence|trace evidence|session evidence/i, icon: Layers },
];

export function evidenceIconFor(label: string): LucideIcon {
  return EVIDENCE_ICON_ENTRIES.find((entry) => entry.match.test(label))?.icon ?? Layers;
}

const SAMPLE_EVIDENCE: Record<string, string> = {
  "User message": "How do I reset my database connection pool?",
  "Assistant output":
    "You can reset the pool with `pool.end()` followed by re-initializing the client. Make sure active queries finish first.",
  "Assistant answer":
    "You can reset the pool with `pool.end()` followed by re-initializing the client.",
  "Expected output": "Call `pool.end()`, wait for idle connections, then recreate the pool.",
  "Failure mode": "Premature pool shutdown while queries are still running.",
  "Tool call sequence": "1. list_connections → 2. drain_pool → 3. recreate_pool",
  "Reasoning chain":
    "Identify active connections → verify idle state → terminate pool → recreate with same config.",
  "Execution steps": "Parse request → inspect pool metrics → execute drain → confirm recreation.",
  "Predicted SQL": "SELECT id, name FROM customers WHERE region = 'EMEA' LIMIT 100;",
  "Golden SQL": "SELECT id, name FROM customers WHERE region = 'EMEA';",
  "Generated chart or SVG": "<svg viewBox='0 0 400 240'>...</svg>",
  "Observed tool calls": "search_docs(query='connection pool reset')",
  "Conversation history": "[turn 1] user asks about pool reset; [turn 2] assistant suggests drain flow",
};

function sampleForEvidence(label: string) {
  if (SAMPLE_EVIDENCE[label]) {
    return SAMPLE_EVIDENCE[label];
  }

  const matched = Object.entries(SAMPLE_EVIDENCE).find(([key]) =>
    label.toLowerCase().includes(key.toLowerCase()),
  );
  if (matched) {
    return matched[1];
  }

  return `[Sample ${label.toLowerCase()}]`;
}

export function isLlmMetricType(type: string) {
  return type.trim().toUpperCase() === "LLM";
}

const METRIC_BUCKET_BY_LEVEL: Record<string, string> = {
  sql: "sql",
  chart: "chart",
  tool: "tool",
  overall: "overall",
  span: "span",
  trace: "trace",
  session: "session",
};

export function metricBucketFor(metric: Pick<DashboardMetricItem, "id" | "level">) {
  const fromLevel = METRIC_BUCKET_BY_LEVEL[metric.level.trim().toLowerCase()];
  if (fromLevel) return fromLevel;

  const id = metric.id.trim().toLowerCase();
  if (id.startsWith("sql_") || id === "execution_accuracy") return "sql";
  if (id.startsWith("chart_")) return "chart";
  if (id.startsWith("tool_")) return "tool";
  if (id.startsWith("bird_")) return "trace";
  return "overall";
}

function sampleCaseForBucket(bucket: string) {
  if (bucket === "sql") {
    return {
      input: "'How many orders are there?'",
      groundTruth: "'SELECT COUNT(*) FROM orders'",
    };
  }
  if (bucket === "chart") {
    return {
      input: "'Draw a bar chart of monthly revenue'",
      groundTruth: "'<svg>...</svg>'",
    };
  }
  if (bucket === "tool") {
    return {
      input: "'Look up order 42'",
      groundTruth: "'order found'",
    };
  }
  return {
    input: "'What is 2+2?'",
    groundTruth: "'4'",
  };
}

/** Call-site snippet: run this metric against any agent via the tracing-sdk eval toolkit. */
export function buildMetricUsageSnippet(metric: DashboardMetricItem) {
  const bucket = metricBucketFor(metric);
  const sample = sampleCaseForBucket(bucket);
  const metricId = metric.id;

  return [
    `import { evalSuite } from "@qwery/tracing-sdk/eval";`,
    "",
    `// Replace myAgent.run with whatever agent you want to score.`,
    `await evalSuite("${metric.name} eval", {`,
    `  datasetName: "my-agent-${metricId}",`,
    `  metrics: { ${bucket}: ["${metricId}"] },`,
    `  cases: [`,
    `    {`,
    `      id: "case-1",`,
    `      input: ${sample.input},`,
    `      groundTruth: ${sample.groundTruth},`,
    `      agent: async (input) => myAgent.run(input),`,
    `    },`,
    `  ],`,
    `});`,
  ].join("\n");
}

export function buildExamplePrompt(metric: DashboardMetricItem) {
  const inputs = metric.runtimeInputs.length > 0 ? metric.runtimeInputs : metric.requiredInputs;

  if (!isLlmMetricType(metric.type)) {
    return buildMetricUsageSnippet(metric);
  }

  return [
    "You are an evaluation judge for Qwery Eval.",
    "Score the metric from 0.0 to 1.0 using the evidence below.",
    "",
    ...inputs.flatMap((input) => [`## ${input}`, sampleForEvidence(input), ""]),
    metric.prompt ? ["## Metric-specific criteria", metric.prompt, ""] : [],
    "## Response format",
    '{ "score": 0.0-1.0, "passed": boolean, "detail": "brief rationale" }',
  ]
    .flat()
    .join("\n");
}

export function parsePassThreshold(passCondition: string | null) {
  const match = passCondition?.match(/(\d+(?:\.\d+)?)/);
  if (!match) {
    return 0.8;
  }

  const value = Number.parseFloat(match[1]);
  return Number.isFinite(value) ? value : 0.8;
}

export function shouldShowPassThreshold(passCondition: string | null) {
  if (!passCondition) {
    return true;
  }

  return !/measurement|classification|reported as/i.test(passCondition);
}

export type MetricVersionRow = {
  version: string;
  isDefault: boolean;
  model: string | null;
  judgeCount: number | null;
  projectCount: number | null;
  updatedAt: string | null;
};

export function buildVersionHistory(metric: DashboardMetricItem): MetricVersionRow[] {
  if (!metric.updatedAt && !metric.definitionSource && !metric.rubricId) {
    return [];
  }

  return [
    {
      version: metric.rubricVersion ? `v${metric.rubricVersion}` : "v0",
      isDefault: true,
      model: metric.model,
      judgeCount: metric.judgeCount,
      projectCount: metric.projectCount,
      updatedAt: metric.updatedAt,
    },
  ];
}
