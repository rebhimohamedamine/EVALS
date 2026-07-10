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

export function buildExamplePrompt(metric: DashboardMetricItem) {
  const inputs = metric.runtimeInputs.length > 0 ? metric.runtimeInputs : metric.requiredInputs;

  if (metric.type !== "LLM") {
    return [
      `# ${metric.name} — deterministic evaluation`,
      "",
      "This metric is computed directly by the evaluation engine without an LLM judge prompt.",
      "",
      "## Required evidence",
      ...inputs.map((input) => `- ${input}: ${sampleForEvidence(input)}`),
      "",
      "## Scoring",
      metric.scoringMethod ?? "Computed from available artifacts at evaluation time.",
      "",
      metric.passCondition ?? "Score passes when it is at least 0.8.",
    ].join("\n");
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
