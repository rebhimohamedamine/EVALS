import type {
  EviConfidence,
  EviDiagnosis,
  EviEvidenceItem,
  EviEntityRef,
} from "../../domain/evi";
import type { Trace, TraceStep } from "../../domain/trace";
import {
  buildExecutionTree,
  type ExecutionTreeNode,
} from "../../infrastructure/mcp/execution-tree";
import type { ObservabilityMetricPayload } from "../../infrastructure/persistence/observability-metric.store";

export type TraceEvaluationSnapshot = {
  level: "trace" | "span" | "session";
  entityId: string;
  metrics: ObservabilityMetricPayload[];
};

function stringify(value: unknown, max = 240): string {
  if (typeof value === "string") {
    return value.length > max ? `${value.slice(0, max)}…` : value;
  }
  if (value === null || value === undefined) return "";
  try {
    const raw = JSON.stringify(value);
    return raw.length > max ? `${raw.slice(0, max)}…` : raw;
  } catch {
    return String(value);
  }
}

function findErrorPath(nodes: ExecutionTreeNode[]): ExecutionTreeNode[] {
  for (const node of nodes) {
    if (node.status === "error") return [node];
    const childPath = findErrorPath(node.children);
    if (childPath.length > 0) return [node, ...childPath];
  }
  return [];
}

function flattenNodes(nodes: ExecutionTreeNode[]): ExecutionTreeNode[] {
  return nodes.flatMap((node) => [node, ...flattenNodes(node.children)]);
}

function classifyFailureMode(step: TraceStep | undefined, trace: Trace): string {
  if (!step && trace.error) return "system.api_error";
  if (!step) return "unknown";
  if (step.type === "tool_call") {
    if (step.error?.toLowerCase().includes("timeout")) return "tool.timeout";
    if (step.error) return "tool.invalid_args_or_error";
    const output = stringify(step.output, 80).toLowerCase();
    if (!step.output || output === "" || output === "null" || output === "[]") {
      return "tool.empty_result";
    }
    return "tool.invalid_args_or_error";
  }
  if (step.type === "retrieval") return "retrieval.no_or_bad_context";
  if (step.type === "llm_call") return "model.generation_failure";
  return "system.api_error";
}

function detectToolLoop(steps: readonly TraceStep[]): TraceStep | null {
  const toolNames = steps
    .filter((step) => step.type === "tool_call")
    .map((step) => step.name);
  if (toolNames.length < 3) return null;
  const last = toolNames[toolNames.length - 1];
  const trailing = toolNames.slice(-3);
  if (trailing.every((name) => name === last)) {
    return steps.filter((step) => step.type === "tool_call").at(-1) ?? null;
  }
  return null;
}

function latencyOutlier(steps: readonly TraceStep[]): TraceStep | null {
  if (steps.length === 0) return null;
  const sorted = [...steps].sort((a, b) => b.latencyMs - a.latencyMs);
  const top = sorted[0];
  const median = sorted[Math.floor(sorted.length / 2)]?.latencyMs ?? 0;
  if (top && median > 0 && top.latencyMs >= median * 3 && top.latencyMs >= 1000) {
    return top;
  }
  return null;
}

function evidenceId(prefix: string, index: number): string {
  return `${prefix}-${index + 1}`;
}

function collectFailedMetrics(
  evaluations: readonly TraceEvaluationSnapshot[] | undefined,
): ObservabilityMetricPayload[] {
  if (!evaluations?.length) return [];
  return evaluations.flatMap((evaluation) =>
    evaluation.metrics.filter((metric) => metric.passed === false),
  );
}

/**
 * Deterministic Phase-1 diagnosis: extracts confirmed signals from a single
 * trace (errors, tool loops, latency outliers, evaluation scores) without an LLM.
 */
export function diagnoseTrace(
  trace: Trace,
  evaluations?: readonly TraceEvaluationSnapshot[],
): EviDiagnosis {
  const tree = buildExecutionTree(trace.steps);
  const errorPath = findErrorPath(tree);
  const errorNode = errorPath.at(-1);
  const errorStep = errorNode
    ? trace.steps.find((step) => step.id === errorNode.id)
    : undefined;
  const toolLoopStep = detectToolLoop(trace.steps);
  const slowStep = latencyOutlier(trace.steps);
  const failedMetrics = collectFailedMetrics(evaluations);
  const evidence: EviEvidenceItem[] = [];
  let index = 0;

  const traceRef: EviEntityRef = { type: "trace", id: trace.id };
  evidence.push({
    id: evidenceId("ev", index++),
    kind: "trace",
    ref: traceRef,
    summary: `Trace status=${trace.status}, latency=${trace.totalLatencyMs}ms, steps=${trace.steps.length}`,
    confidence: "confirmed",
  });

  if (trace.error) {
    evidence.push({
      id: evidenceId("ev", index++),
      kind: "trace",
      ref: traceRef,
      summary: `Trace error: ${stringify(trace.error, 200)}`,
      confidence: "confirmed",
    });
  }

  if (errorStep) {
    evidence.push({
      id: evidenceId("ev", index++),
      kind: "span",
      ref: { type: "span", id: errorStep.id, trace_id: trace.id },
      summary: `Failing ${errorStep.type} span "${errorStep.name}": ${stringify(errorStep.error ?? "error", 200)}`,
      confidence: "confirmed",
    });
  }

  if (toolLoopStep) {
    evidence.push({
      id: evidenceId("ev", index++),
      kind: "span",
      ref: { type: "span", id: toolLoopStep.id, trace_id: trace.id },
      summary: `Repeated tool call "${toolLoopStep.name}" detected (tool loop)`,
      confidence: "strong",
    });
  }

  if (slowStep) {
    evidence.push({
      id: evidenceId("ev", index++),
      kind: "span",
      ref: { type: "span", id: slowStep.id, trace_id: trace.id },
      summary: `Latency outlier: "${slowStep.name}" took ${slowStep.latencyMs}ms`,
      confidence: "confirmed",
    });
  }

  for (const metric of failedMetrics.slice(0, 5)) {
    evidence.push({
      id: evidenceId("ev", index++),
      kind: "eval_result",
      ref: traceRef,
      summary: `Metric "${metric.metric}" failed (score=${metric.score})${metric.detail ? `: ${stringify(metric.detail, 160)}` : ""}`,
      confidence: "confirmed",
    });
  }

  const flat = flattenNodes(tree);
  const slowestSelf = [...flat].sort((a, b) => b.selfLatencyMs - a.selfLatencyMs)[0];
  if (slowestSelf && slowestSelf.selfLatencyMs >= 500) {
    evidence.push({
      id: evidenceId("ev", index++),
      kind: "span",
      ref: { type: "span", id: slowestSelf.id, trace_id: trace.id },
      summary: `Highest self-latency: "${slowestSelf.name}" (${slowestSelf.selfLatencyMs}ms)`,
      confidence: "confirmed",
    });
  }

  const evalUnknownRemoved =
    failedMetrics.length > 0
      ? []
      : ["No evaluation metric results were found for this trace"];

  if (errorStep || trace.status === "failed" || trace.error) {
    const failureMode = classifyFailureMode(errorStep, trace);
    const what = errorStep
      ? `Execution failed in ${errorStep.type} span "${errorStep.name}".`
      : `Trace marked failed${trace.error ? `: ${stringify(trace.error, 160)}` : "."}`;
    const cause = errorStep?.error
      ? `Immediate cause is the error on span "${errorStep.name}": ${stringify(errorStep.error, 200)}`
      : toolLoopStep
        ? `Agent appears stuck calling "${toolLoopStep.name}" repeatedly.`
        : "A terminal failure was recorded but no single span error was found.";

    return {
      what_happened: what,
      likely_cause: cause,
      confidence: errorStep?.error ? "confirmed" : "possible",
      failure_mode: failureMode,
      evidence,
      unknowns: [
        "Cross-trace recurrence not checked yet — ask if this is happening elsewhere",
        ...evalUnknownRemoved,
      ],
      recommended_next_steps: [
        errorStep
          ? `Inspect span "${errorStep.name}" inputs/outputs`
          : "Inspect the execution tree for the first error node",
        "Ask Evi: is this happening elsewhere?",
        "Compare with a successful trace for the same input pattern",
      ],
    };
  }

  if (failedMetrics.length > 0) {
    const top = failedMetrics[0]!;
    const toolRelated = /tool/i.test(top.metric);
    return {
      what_happened: `Trace completed without hard errors, but ${failedMetrics.length} evaluation metric(s) failed.`,
      likely_cause: toolRelated
        ? `Evaluation signal points at tool behavior via failed metric "${top.metric}" (score=${top.score}).`
        : `Evaluation signal points at output quality via failed metric "${top.metric}" (score=${top.score}).`,
      confidence: "strong",
      failure_mode: toolRelated
        ? "eval.tool_metric_failure"
        : "eval.metric_regression",
      evidence,
      unknowns: [
        "Cross-trace recurrence not checked yet — ask if this is happening elsewhere",
      ],
      recommended_next_steps: [
        `Review judge/detail text for metric "${top.metric}"`,
        "Ask Evi: is this happening elsewhere?",
        "Compare with a high-scoring successful trace",
      ],
    };
  }

  if (toolLoopStep) {
    return {
      what_happened: `Trace completed but shows a repeated tool-call pattern on "${toolLoopStep.name}".`,
      likely_cause: "Agent may be stuck in a tool loop without making progress.",
      confidence: "strong",
      failure_mode: "tool.loop",
      evidence,
      unknowns: ["Whether the loop produced a correct final answer"],
      recommended_next_steps: [
        `Review the arguments passed to "${toolLoopStep.name}"`,
        "Check whether tool results were empty or unusable",
      ],
    };
  }

  if (slowStep) {
    return {
      what_happened: `Trace succeeded but is dominated by span "${slowStep.name}" (${slowStep.latencyMs}ms).`,
      likely_cause: `Latency concentrated in ${slowStep.type} "${slowStep.name}".`,
      confidence: "confirmed",
      failure_mode: "performance.latency_spike",
      evidence,
      unknowns: [
        "Whether this exceeds the project's usual p95 for this span type",
      ],
      recommended_next_steps: [
        `Drill into span "${slowStep.name}"`,
        "Ask Evi why this span is taking so long",
        "Compare latency with recent successful traces",
      ],
    };
  }

  return {
    what_happened: `Trace completed successfully in ${trace.totalLatencyMs}ms across ${trace.steps.length} steps.`,
    likely_cause:
      "No error, tool-loop, latency-outlier, or failed evaluation signal was detected.",
    confidence: "confirmed",
    failure_mode: "none",
    evidence,
    unknowns: [
      ...evalUnknownRemoved,
      "Semantic correctness beyond available metrics may still need a more specific question",
    ],
    recommended_next_steps: [
      "If the answer looks wrong, ask why the final answer ignored context or chose a tool",
      "Run metrics on this trace for stronger diagnosis",
    ],
  };
}

export function formatDiagnosisMessage(diagnosis: EviDiagnosis): string {
  const lines = [
    `**What happened:** ${diagnosis.what_happened}`,
    "",
    `**Likely cause:** ${diagnosis.likely_cause}`,
    "",
    `**Confidence:** ${diagnosis.confidence}`,
  ];
  if (diagnosis.failure_mode && diagnosis.failure_mode !== "none") {
    lines.push(`**Failure mode:** \`${diagnosis.failure_mode}\``);
  }
  if (diagnosis.evidence.length > 0) {
    lines.push("", "**Evidence:**");
    for (const item of diagnosis.evidence) {
      lines.push(`- [${item.confidence}] ${item.summary}`);
    }
  }
  if (diagnosis.unknowns.length > 0) {
    lines.push("", "**What we don't know yet:**");
    for (const unknown of diagnosis.unknowns) {
      lines.push(`- ${unknown}`);
    }
  }
  if (diagnosis.recommended_next_steps.length > 0) {
    lines.push("", "**Recommended next steps:**");
    for (const step of diagnosis.recommended_next_steps) {
      lines.push(`- ${step}`);
    }
  }
  return lines.join("\n");
}

export function confidenceRank(value: EviConfidence): number {
  switch (value) {
    case "confirmed":
      return 4;
    case "strong":
      return 3;
    case "possible":
      return 2;
    case "unknown":
      return 1;
  }
}
