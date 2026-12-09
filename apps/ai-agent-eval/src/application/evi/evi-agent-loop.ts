import type {
  EviAgentStep,
  EviChartSpec,
  EviCurrentUIContext,
  EviNavLink,
} from "../../domain/evi";
import type { TraceId } from "../../domain/trace";
import type { GetTraceUseCase } from "../use-cases/get-trace.use-case";
import type { ListTracesUseCase } from "../use-cases/list-traces.use-case";
import {
  diagnoseTrace,
  formatDiagnosisMessage,
} from "./diagnose-trace";
import {
  buildFailureSignature,
  clusterFailures,
  findSimilarFailures,
} from "./failure-signature";
import type { ObservabilityMetricStore } from "../../infrastructure/persistence/observability-metric.store";
import type { DiagnosticStore } from "../../infrastructure/persistence/diagnostic.store";
import type { CompareVersionsUseCase } from "../use-cases/compare-versions.use-case";
import type { GetEvaluationRunUseCase } from "../use-cases/get-evaluation-run.use-case";
import type { EvaluationRunId } from "../../domain/evaluation";
import { explainEvalRegression } from "./explain-eval-regression";
import {
  completePromptOptimizationChat,
  streamPromptOptimizationChat,
  type PromptOptimizationChatMessage,
  type PromptOptimizationLlmTarget,
} from "../prompt-optimization-llm";

const MAX_TOOL_ROUNDS = 6;

export type EviToolContext = {
  projectId: string;
  apiKey: string;
  uiContext: EviCurrentUIContext;
  getTrace: GetTraceUseCase;
  listTraces: ListTracesUseCase;
  metricStore?: ObservabilityMetricStore | null;
  diagnosticStore?: DiagnosticStore | null;
  compareVersions?: CompareVersionsUseCase | null;
  getEvaluationRun?: GetEvaluationRunUseCase | null;
};

export type EviAgentLoopResult = {
  content: string;
  steps: EviAgentStep[];
  nav_links: EviNavLink[];
  model: string;
};

/**
 * Runs one completion call and, when `onDelta` is given, forwards text to it
 * live as it streams in. Tool-call and chart replies are fenced JSON blocks
 * the UI should never see raw, so forwarding pauses the moment a `\`\`\`tool`
 * or `\`\`\`chart` fence starts — which in practice means genuine tool-call
 * rounds (fence at position 0) stream nothing, while a normal final answer
 * streams in full. The complete, unfiltered text is still returned so the
 * existing tool-call/chart parsing below is unaffected.
 */
async function completeRoundStreamed(
  target: PromptOptimizationLlmTarget,
  messages: PromptOptimizationChatMessage[],
  onDelta?: (text: string) => void,
): Promise<string> {
  if (!onDelta) {
    return completePromptOptimizationChat(target, messages);
  }

  let acc = "";
  let emitted = 0;
  let suppressed = false;

  await streamPromptOptimizationChat(target, messages, (delta) => {
    acc += delta;
    if (suppressed) return;

    const lookback = Math.max(0, emitted - 6);
    const fenceIndex = acc.slice(lookback).search(/```(tool|chart)/);
    if (fenceIndex !== -1) {
      const absoluteIndex = lookback + fenceIndex;
      if (absoluteIndex > emitted) {
        onDelta(acc.slice(emitted, absoluteIndex));
      }
      emitted = acc.length;
      suppressed = true;
      return;
    }

    if (acc.length > emitted) {
      onDelta(acc.slice(emitted));
      emitted = acc.length;
    }
  });

  return acc;
}

type ToolDefinition = {
  name: string;
  description: string;
  execute: (
    args: Record<string, unknown>,
    ctx: EviToolContext,
  ) => Promise<{ summary: string; data?: unknown; chart?: EviChartSpec }>;
};

const TOOLS: ToolDefinition[] = [
  {
    name: "list_recent_traces",
    description:
      "List recent traces in the current time window (any status). Prefer this FIRST for /analyze or overview questions. Returns id, status, error, latencyMs.",
    execute: async (args, ctx) => {
      const limit = clampInt(args.limit, 1, 50, 25);
      const traces = await ctx.listTraces.execute({
        apiKey: ctx.apiKey,
        filter: {
          projectId: ctx.projectId,
          projectScoped: true,
          since: sinceFromContext(ctx.uiContext),
          limit,
        },
      });
      const failed = traces.filter(
        (trace) => trace.status === "failed" || Boolean(trace.error),
      ).length;
      const avgLatency =
        traces.length === 0
          ? 0
          : Math.round(
              traces.reduce((sum, trace) => sum + trace.totalLatencyMs, 0) /
                traces.length,
            );
      return {
        summary: `${traces.length} traces (failed/errored=${failed}, avgLatencyMs=${avgLatency})`,
        data: {
          count: traces.length,
          failedOrErrored: failed,
          avgLatencyMs: avgLatency,
          traces: traces.map((trace) => ({
            id: trace.id,
            status: trace.status,
            error: trace.error,
            latencyMs: trace.totalLatencyMs,
            startedAt: trace.startedAt.toISOString(),
            conversationId: trace.conversationId,
          })),
        },
      };
    },
  },
  {
    name: "get_trace",
    description:
      "Load one trace by real id from focus or a prior list_* tool result. NEVER invent an id.",
    execute: async (args, ctx) => {
      const resolved = requireTraceId(args, ctx.uiContext);
      if (resolved.ok === false) {
        return { summary: resolved.summary, data: null };
      }

      const trace = await ctx.getTrace.execute({
        traceId: resolved.value as TraceId,
        apiKey: ctx.apiKey,
        projectScoped: true,
      });
      if (trace.projectId !== ctx.projectId) {
        return { summary: "Trace not in this project", data: null };
      }
      return {
        summary: `Trace ${trace.id} status=${trace.status} steps=${trace.steps.length} latency=${trace.totalLatencyMs}ms`,
        data: {
          id: trace.id,
          status: trace.status,
          error: trace.error,
          latencyMs: trace.totalLatencyMs,
          model: trace.modelName,
          input: truncate(JSON.stringify(trace.input), 500),
          output: truncate(JSON.stringify(trace.output), 500),
          steps: trace.steps.slice(0, 40).map((step) => ({
            id: step.id,
            type: step.type,
            name: step.name,
            error: step.error,
            latencyMs: step.latencyMs,
          })),
        },
      };
    },
  },
  {
    name: "diagnose_trace",
    description:
      "Deterministic diagnosis of a real trace id (errors, tools, latency, metrics).",
    execute: async (args, ctx) => {
      const resolved = requireTraceId(args, ctx.uiContext);
      if (resolved.ok === false) {
        return { summary: resolved.summary, data: null };
      }

      const trace = await ctx.getTrace.execute({
        traceId: resolved.value as TraceId,
        apiKey: ctx.apiKey,
        projectScoped: true,
      });
      let evaluations = undefined;
      if (ctx.metricStore) {
        try {
          const result = await ctx.metricStore.getResultsForEntity({
            projectId: ctx.projectId,
            level: "trace",
            entityId: trace.id,
          });
          if (result) {
            evaluations = [
              {
                level: "trace" as const,
                entityId: result.entityId,
                metrics: result.metrics,
              },
            ];
          }
        } catch {
          // ignore
        }
      }
      const diagnosis = diagnoseTrace(trace, evaluations);
      return {
        summary: `${diagnosis.failure_mode}: ${diagnosis.likely_cause}`,
        data: {
          ...diagnosis,
          formatted: formatDiagnosisMessage(diagnosis),
        },
      };
    },
  },
  {
    name: "list_failed_traces",
    description:
      "List recent problem traces (status=failed OR non-null error). Use after list_recent_traces if you only want failures.",
    execute: async (args, ctx) => {
      const limit = clampInt(args.limit, 1, 50, 40);
      const traces = await ctx.listTraces.execute({
        apiKey: ctx.apiKey,
        filter: {
          projectId: ctx.projectId,
          projectScoped: true,
          since: sinceFromContext(ctx.uiContext),
          limit,
        },
      });
      const problem = traces.filter(
        (trace) => trace.status === "failed" || Boolean(trace.error),
      );
      return {
        summary: `${problem.length} problem traces (from ${traces.length} scanned)`,
        data: problem.map((trace) => ({
          id: trace.id,
          status: trace.status,
          error: trace.error,
          latencyMs: trace.totalLatencyMs,
          startedAt: trace.startedAt.toISOString(),
        })),
      };
    },
  },
  {
    name: "find_similar_failures",
    description: "Find traces with a similar failure signature to a seed trace id.",
    execute: async (args, ctx) => {
      const resolved = requireTraceId(args, ctx.uiContext);
      if (resolved.ok === false) {
        return { summary: resolved.summary, data: null };
      }

      const seed = await ctx.getTrace.execute({
        traceId: resolved.value as TraceId,
        apiKey: ctx.apiKey,
        projectScoped: true,
      });
      const signature = buildFailureSignature(seed);
      const candidates = await ctx.listTraces.execute({
        apiKey: ctx.apiKey,
        filter: {
          projectId: ctx.projectId,
          projectScoped: true,
          since: sinceFromContext(ctx.uiContext),
          limit: 200,
        },
      });
      const matches = findSimilarFailures({
        seed: signature,
        candidates,
        excludeTraceId: seed.id,
        limit: 20,
      });
      return {
        summary: `${matches.length} similar failures`,
        data: { signature, matches },
      };
    },
  },
  {
    name: "cluster_failures",
    description:
      "Cluster recurring failures among traces that have errors. Returns 0 clusters if nothing failed.",
    execute: async (args, ctx) => {
      const traces = await ctx.listTraces.execute({
        apiKey: ctx.apiKey,
        filter: {
          projectId: ctx.projectId,
          projectScoped: true,
          since: sinceFromContext(ctx.uiContext),
          limit: 200,
        },
      });
      const withProblems = traces.filter(
        (trace) => trace.status === "failed" || Boolean(trace.error),
      );
      const clusters = clusterFailures({
        traces: withProblems.length > 0 ? withProblems : traces,
        minClusterSize: 2,
        limit: clampInt(args.limit, 1, 20, 8),
      });
      return {
        summary: `${clusters.length} clusters from ${traces.length} traces (${withProblems.length} with errors)`,
        data: {
          scanned: traces.length,
          withErrors: withProblems.length,
          clusters,
        },
      };
    },
  },
  {
    name: "plot_latency",
    description:
      "Build a scatter chart of recent trace latency (x=index, y=latencyMs). Use for visual analysis on /analyze.",
    execute: async (args, ctx) => {
      const limit = clampInt(args.limit, 5, 100, 40);
      const traces = await ctx.listTraces.execute({
        apiKey: ctx.apiKey,
        filter: {
          projectId: ctx.projectId,
          projectScoped: true,
          since: sinceFromContext(ctx.uiContext),
          limit,
        },
      });
      const points = traces.map((trace, index) => ({
        x: index + 1,
        y: trace.totalLatencyMs,
        label: trace.id.slice(0, 8),
        color:
          trace.status === "failed" || trace.error ? "#dc2626" : "#2563eb",
      }));
      const chart: EviChartSpec = {
        kind: "scatter",
        title: "Trace latency",
        xLabel: "Trace #",
        yLabel: "Latency (ms)",
        points,
      };
      return {
        summary: `Plotted ${points.length} traces`,
        data: { count: points.length },
        chart,
      };
    },
  },
  {
    name: "list_diagnostic_issues",
    description:
      "List Diagnostics issues for this project (open by default). Use on diagnostics pages or when asked about recurring issues.",
    execute: async (args, ctx) => {
      if (!ctx.diagnosticStore) {
        return { summary: "Diagnostics store unavailable", data: null };
      }
      const status =
        args.status === "resolved" || args.status === "open"
          ? args.status
          : "open";
      const issues = await ctx.diagnosticStore.listIssues({
        projectId: ctx.projectId,
        status,
        limit: clampInt(args.limit, 1, 50, 20),
      });
      return {
        summary: `${issues.length} ${status} diagnostic issue(s)`,
        data: issues.map((issue) => ({
          id: issue.id,
          title: issue.title,
          severity: issue.severity,
          status: issue.status,
          failureMode: issue.failureMode,
          lastScanCount: issue.lastScanCount,
          occurrenceCount: issue.occurrenceCount,
          sampleTraceIds: issue.sampleTraceIds,
        })),
      };
    },
  },
  {
    name: "get_diagnostic_issue",
    description: "Load one Diagnostics issue by id (summary, root cause, samples).",
    execute: async (args, ctx) => {
      if (!ctx.diagnosticStore) {
        return { summary: "Diagnostics store unavailable", data: null };
      }
      const id =
        String(args.issueId ?? args.id ?? "").trim() ||
        (ctx.uiContext.focus?.type === "diagnostic_issue"
          ? ctx.uiContext.focus.id
          : "");
      if (!id) {
        return {
          summary: "No issueId. Pass a real Diagnostics issue id.",
          data: null,
        };
      }
      const issue = await ctx.diagnosticStore.getIssue(id);
      if (!issue || issue.projectId !== ctx.projectId) {
        return { summary: "Issue not found in this project", data: null };
      }
      return {
        summary: `${issue.severity} · ${issue.title}`,
        data: issue,
      };
    },
  },
  {
    name: "compare_eval_runs",
    description:
      "Compare two evaluation runs (runIdA baseline, runIdB candidate). Returns regression summary and top regressed cases. Prefer UI comparison ids when present.",
    execute: async (args, ctx) => {
      if (!ctx.compareVersions) {
        return { summary: "Compare use-case unavailable", data: null };
      }
      const runIdA =
        String(args.runIdA ?? "").trim() ||
        ctx.uiContext.evaluation_context?.comparison?.run_id_a ||
        "";
      const runIdB =
        String(args.runIdB ?? "").trim() ||
        ctx.uiContext.evaluation_context?.comparison?.run_id_b ||
        "";
      if (!runIdA || !runIdB) {
        return {
          summary:
            "Need runIdA and runIdB (from UI comparison context or arguments).",
          data: null,
        };
      }
      const comparison = await ctx.compareVersions.execute({
        runIdA: runIdA as EvaluationRunId,
        runIdB: runIdB as EvaluationRunId,
      });
      const explained = explainEvalRegression(comparison);
      return {
        summary: `${comparison.summary.regressed} regressed · ${comparison.summary.improved} improved · Δavg ${comparison.summary.avgDelta.toFixed(3)}`,
        data: {
          summary: comparison.summary,
          stats: comparison.stats,
          diagnostics: comparison.diagnostics,
          topRegressions: explained.topRegressions.map((item) => ({
            exampleId: item.exampleId,
            caseId: item.caseId,
            scoreA: item.scoreA,
            scoreB: item.scoreB,
            delta: item.delta,
            input: item.input?.slice(0, 200) ?? null,
          })),
          explanation: explained.message,
          versionA: comparison.versionA,
          versionB: comparison.versionB,
          dataset: comparison.dataset,
        },
      };
    },
  },
  {
    name: "get_eval_run",
    description: "Load one evaluation run metadata (status, agent version, dataset).",
    execute: async (args, ctx) => {
      if (!ctx.getEvaluationRun) {
        return { summary: "Eval run use-case unavailable", data: null };
      }
      const runId =
        String(args.runId ?? args.id ?? "").trim() ||
        (ctx.uiContext.focus?.type === "eval_run"
          ? ctx.uiContext.focus.id
          : ctx.uiContext.evaluation_context?.run_id) ||
        "";
      if (!runId) {
        return { summary: "No runId provided", data: null };
      }
      const run = await ctx.getEvaluationRun.execute(runId as EvaluationRunId);
      return {
        summary: `Run ${run.id} status=${run.status} version=${run.agentVersion}`,
        data: {
          id: run.id,
          datasetId: run.datasetId,
          agentVersion: run.agentVersion,
          status: run.status,
          errorMessage: run.errorMessage,
          createdAt: run.createdAt.toISOString(),
          completedAt: run.completedAt?.toISOString() ?? null,
        },
      };
    },
  },
];

function requireTraceId(
  args: Record<string, unknown>,
  uiContext: EviCurrentUIContext,
): { ok: true; value: string } | { ok: false; summary: string } {
  const fromArgs = String(args.traceId ?? args.id ?? "").trim();
  if (fromArgs && fromArgs !== "undefined" && fromArgs !== "null") {
    return { ok: true as const, value: fromArgs };
  }
  const focus = uiContext.focus;
  if (focus?.type === "trace" && focus.id) {
    return { ok: true as const, value: focus.id };
  }
  if (focus?.type === "span" && focus.trace_id) {
    return { ok: true as const, value: focus.trace_id };
  }
  const selected = uiContext.selection?.find(
    (item) => item.type === "trace" || item.type === "span",
  );
  if (selected?.type === "trace") {
    return { ok: true as const, value: selected.id };
  }
  if (selected?.type === "span") {
    return { ok: true as const, value: selected.trace_id };
  }
  return {
    ok: false as const,
    summary:
      "No traceId. Call list_recent_traces first and pass a real id — do not invent one.",
  };
}
export async function runEviAgentLoop(params: {
  target: PromptOptimizationLlmTarget;
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  toolContext: EviToolContext;
  onDelta?: (text: string) => void;
}): Promise<EviAgentLoopResult> {
  const steps: EviAgentStep[] = [];
  const navLinks: EviNavLink[] = [];
  const toolSummaries: string[] = [];
  const system = buildSystemPrompt(params.toolContext.uiContext);
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: system },
    ...params.history.slice(-8),
    { role: "user", content: params.message },
  ];

  steps.push({
    type: "thought",
    content: "Planning investigation from screen context and available tools.",
  });

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const raw = await completeRoundStreamed(params.target, messages, params.onDelta);
    const toolCall = parseToolCall(raw);
    if (!toolCall) {
      const chart = parseChart(raw);
      if (chart) {
        steps.push({ type: "chart", chart });
      }
      let content = stripFences(raw).trim();
      if (isHollowAnswer(content)) {
        // The hollow reply (e.g. "Done.") was already streamed live via
        // onDelta before we could tell it was hollow — the retried answer
        // below streams in right after it rather than replacing it. Rare in
        // practice (the system prompt tells the model never to reply with
        // only "Done") and harmless: the final `content` returned to the
        // caller is the retried text either way.
        content = await requestFinalAnswer({
          target: params.target,
          messages,
          toolSummaries,
          onDelta: params.onDelta,
        });
      }
      if (isHollowAnswer(content)) {
        content = synthesizeFromTools(toolSummaries);
      }
      return {
        content,
        steps,
        nav_links: dedupe(navLinks).slice(0, 8),
        model: params.target.config.model,
      };
    }

    steps.push({
      type: "thought",
      content: `Calling tool ${toolCall.name}.`,
    });
    steps.push({
      type: "tool_call",
      name: toolCall.name,
      arguments: toolCall.arguments,
    });

    const tool = TOOLS.find((item) => item.name === toolCall.name);
    if (!tool) {
      const summary = `Unknown tool: ${toolCall.name}`;
      toolSummaries.push(`${toolCall.name}: ${summary}`);
      steps.push({ type: "tool_result", name: toolCall.name, summary, ok: false });
      messages.push({ role: "assistant", content: raw });
      messages.push({
        role: "user",
        content: `TOOL_RESULT ${toolCall.name}: ${summary}`,
      });
      continue;
    }

    try {
      const result = await tool.execute(toolCall.arguments, params.toolContext);
      toolSummaries.push(`${toolCall.name}: ${result.summary}`);
      steps.push({
        type: "tool_result",
        name: toolCall.name,
        summary: result.summary,
        ok: true,
      });
      if (result.chart) {
        steps.push({ type: "chart", chart: result.chart });
      }
      collectNavLinks(result.data, params.toolContext.projectId, navLinks);
      messages.push({ role: "assistant", content: raw });
      messages.push({
        role: "user",
        content: `TOOL_RESULT ${toolCall.name}:\n${JSON.stringify(result.data ?? { summary: result.summary }).slice(0, 6000)}`,
      });
    } catch (error) {
      const summary = error instanceof Error ? error.message : "Tool failed";
      toolSummaries.push(`${toolCall.name}: ERROR ${summary}`);
      steps.push({
        type: "tool_result",
        name: toolCall.name,
        summary,
        ok: false,
      });
      messages.push({ role: "assistant", content: raw });
      messages.push({
        role: "user",
        content: `TOOL_RESULT ${toolCall.name} ERROR: ${summary}`,
      });
    }
  }

  const forced = await requestFinalAnswer({
    target: params.target,
    messages,
    toolSummaries,
    onDelta: params.onDelta,
  });
  return {
    content: isHollowAnswer(forced)
      ? synthesizeFromTools(toolSummaries)
      : forced,
    steps,
    nav_links: dedupe(navLinks).slice(0, 8),
    model: params.target.config.model,
  };
}

function isHollowAnswer(content: string): boolean {
  const normalized = content.trim().toLowerCase();
  return (
    !normalized ||
    normalized === "done" ||
    normalized === "done." ||
    normalized === "ok" ||
    normalized === "ok."
  );
}

async function requestFinalAnswer(params: {
  target: PromptOptimizationLlmTarget;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  toolSummaries: string[];
  onDelta?: (text: string) => void;
}): Promise<string> {
  const nudge = [
    "Do NOT call more tools.",
    "Write the final analysis now in markdown.",
    "Cover: volume, failures/errors, latency, patterns, and concrete next steps.",
    "If nothing failed, say so explicitly and still summarize the healthy traffic.",
    "Never reply with only 'Done'.",
    "",
    "Tool results so far:",
    ...params.toolSummaries.map((line) => `- ${line}`),
  ].join("\n");
  const raw = await completeRoundStreamed(
    params.target,
    [...params.messages, { role: "user", content: nudge }],
    params.onDelta,
  );
  return stripFences(raw).trim();
}

function synthesizeFromTools(toolSummaries: string[]): string {
  if (toolSummaries.length === 0) {
    return "No tool results yet. Try `/analyze` again or open a specific failed trace.";
  }
  return [
    "**Investigation summary** (auto-synthesized — model returned an empty final answer):",
    ...toolSummaries.map((line) => `- ${line}`),
    "",
    "If there are traces but 0 failures, traffic looks healthy in this window — open a slow/failed row and ask why it failed.",
  ].join("\n");
}

function buildSystemPrompt(uiContext: EviCurrentUIContext): string {
  const toolDocs = TOOLS.map(
    (tool) => `- ${tool.name}: ${tool.description}`,
  ).join("\n");
  const focusHint =
    uiContext.focus?.type === "trace"
      ? `Focused trace id: ${uiContext.focus.id}`
      : uiContext.focus?.type === "span"
        ? `Focused span ${uiContext.focus.id} on trace ${uiContext.focus.trace_id}`
        : "No focused trace — start with list_recent_traces, not get_trace.";
  return [
    "You are Evi, an evaluation-first observability and debugging copilot inside Evals.",
    "You investigate traces, spans, failures, latency, and evaluation metrics.",
    "You do NOT edit code, run agents, or deploy anything.",
    "",
    focusHint,
    "",
    "Current UI context (JSON):",
    JSON.stringify(uiContext).slice(0, 2500),
    "",
    "Tools:",
    toolDocs,
    "",
    "Workflow rules:",
    "1. For overview/analyze: call list_recent_traces first (and plot_latency if useful).",
    "2. NEVER call get_trace / diagnose_trace / find_similar_failures without a real id from focus or a prior list_* result.",
    "3. 0 failed traces is a valid finding — still summarize latency and volume; do not invent failures.",
    "4. When finished, reply with a real markdown analysis (bullets). Never answer with only 'Done'.",
    "",
    "When you need a tool, reply with ONLY this fenced block:",
    "```tool",
    '{"name":"tool_name","arguments":{...}}',
    "```",
    "After you have enough evidence, reply with a normal markdown answer.",
    "If a chart would help, you may also emit:",
    "```chart",
    '{"kind":"scatter","title":"...","xLabel":"...","yLabel":"...","points":[{"x":1,"y":10,"label":"abc","color":"#2563eb"}]}',
    "```",
  ].join("\n");
}

function parseToolCall(
  text: string,
): { name: string; arguments: Record<string, unknown> } | null {
  const fenced = text.match(/```tool\s*([\s\S]*?)```/i);
  const raw = fenced?.[1]?.trim() ?? null;
  const candidate =
    raw ??
    (text.trim().startsWith("{") && text.includes('"name"') ? text.trim() : null);
  if (!candidate) return null;
  try {
    const parsed = JSON.parse(candidate) as {
      name?: unknown;
      arguments?: unknown;
      args?: unknown;
    };
    if (typeof parsed.name !== "string" || !parsed.name.trim()) return null;
    const args =
      parsed.arguments && typeof parsed.arguments === "object"
        ? (parsed.arguments as Record<string, unknown>)
        : parsed.args && typeof parsed.args === "object"
          ? (parsed.args as Record<string, unknown>)
          : {};
    return { name: parsed.name.trim(), arguments: args };
  } catch {
    return null;
  }
}

function parseChart(text: string): EviChartSpec | null {
  const fenced = text.match(/```chart\s*([\s\S]*?)```/i);
  if (!fenced?.[1]) return null;
  try {
    const parsed = JSON.parse(fenced[1]) as EviChartSpec;
    if (!parsed?.kind || !Array.isArray(parsed.points)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function stripFences(text: string): string {
  return text
    .replace(/```tool[\s\S]*?```/gi, "")
    .replace(/```chart[\s\S]*?```/gi, "")
    .trim();
}

function sinceFromContext(uiContext: EviCurrentUIContext): Date {
  if (uiContext.time_range?.from) {
    const parsed = Date.parse(uiContext.time_range.from);
    if (!Number.isNaN(parsed)) return new Date(parsed);
  }
  return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
}

function clampInt(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function collectNavLinks(
  data: unknown,
  projectId: string,
  navLinks: EviNavLink[],
): void {
  if (!data || typeof data !== "object") return;
  const record = data as Record<string, unknown>;
  if (typeof record.id === "string" && typeof record.signatureKey === "string") {
    navLinks.push({
      label: `Issue ${record.id.slice(0, 8)}`,
      href: `/dashboard/projects/${projectId}/diagnostics?issueId=${record.id}`,
    });
  }
  if (typeof record.id === "string" && !record.signatureKey) {
    navLinks.push({
      label: `Trace ${record.id.slice(0, 8)}`,
      href: `/dashboard/projects/${projectId}/traces/${record.id}`,
    });
  }
  if (Array.isArray(record.matches)) {
    for (const match of record.matches.slice(0, 5)) {
      if (match && typeof match === "object" && typeof (match as { traceId?: unknown }).traceId === "string") {
        const id = (match as { traceId: string }).traceId;
        navLinks.push({
          label: `Trace ${id.slice(0, 8)}`,
          href: `/dashboard/projects/${projectId}/traces/${id}`,
        });
      }
    }
  }
  if (Array.isArray(record.traces)) {
    for (const item of record.traces.slice(0, 5)) {
      if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
        const id = (item as { id: string }).id;
        navLinks.push({
          label: `Trace ${id.slice(0, 8)}`,
          href: `/dashboard/projects/${projectId}/traces/${id}`,
        });
      }
    }
  }
  if (Array.isArray(record.sampleTraceIds)) {
    for (const id of record.sampleTraceIds.slice(0, 5)) {
      if (typeof id === "string") {
        navLinks.push({
          label: `Trace ${id.slice(0, 8)}`,
          href: `/dashboard/projects/${projectId}/traces/${id}`,
        });
      }
    }
  }
  if (Array.isArray(data)) {
    for (const item of data.slice(0, 5)) {
      if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
        const id = (item as { id: string }).id;
        navLinks.push({
          label: `Trace ${id.slice(0, 8)}`,
          href: `/dashboard/projects/${projectId}/traces/${id}`,
        });
      }
    }
  }
}

function dedupe(links: EviNavLink[]): EviNavLink[] {
  const seen = new Set<string>();
  const out: EviNavLink[] = [];
  for (const link of links) {
    if (seen.has(link.href)) continue;
    seen.add(link.href);
    out.push(link);
  }
  return out;
}
