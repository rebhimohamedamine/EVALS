import { v4 as uuidv4 } from "uuid";
import type {
  EviChatResponse,
  EviCurrentUIContext,
  EviEntityRef,
  EviNavLink,
} from "../../domain/evi";
import type { TraceId } from "../../domain/trace";
import type { GetTraceUseCase } from "../use-cases/get-trace.use-case";
import type { ListTracesUseCase } from "../use-cases/list-traces.use-case";
import { TraceNotFoundError } from "../errors";
import {
  diagnoseTrace,
  formatDiagnosisMessage,
  type TraceEvaluationSnapshot,
} from "../evi/diagnose-trace";
import {
  buildFailureSignature,
  clusterFailures,
  findSimilarFailures,
  type FailureSignature,
} from "../evi/failure-signature";
import { runEviAgentLoop } from "../evi/evi-agent-loop";
import type { ObservabilityMetricStore } from "../../infrastructure/persistence/observability-metric.store";
import type { LLMJudgeIntegrationStore } from "../../infrastructure/persistence/llm-judge-integration.store";
import type { DiagnosticStore } from "../../infrastructure/persistence/diagnostic.store";
import type { CompareVersionsUseCase } from "./compare-versions.use-case";
import type { GetEvaluationRunUseCase } from "./get-evaluation-run.use-case";
import type { EvaluationRunId } from "../../domain/evaluation";
import {
  explainEvalRegression,
  formatEvalRunBrief,
} from "../evi/explain-eval-regression";

export type AskEviCommand = {
  projectId: string;
  message: string;
  uiContext: EviCurrentUIContext;
  conversationId?: string;
  apiKey?: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  /** Called with each chunk of the LLM's final answer as it streams in. */
  onDelta?: (text: string) => void;
};

type ConversationMemory = {
  subject?: EviEntityRef;
  failureMode?: string;
  signature?: FailureSignature;
  seedTraceId?: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
};

type EviIntent =
  | "diagnose_focus"
  | "find_similar"
  | "find_recurring"
  | "explain_regression"
  | "help";

export class AskEviUseCase {
  private readonly memory = new Map<string, ConversationMemory>();

  constructor(
    private readonly getTrace: GetTraceUseCase,
    private readonly listTraces: ListTracesUseCase,
    private readonly metricStore?: ObservabilityMetricStore | null,
    private readonly llmStore?: LLMJudgeIntegrationStore | null,
    private readonly diagnosticStore?: DiagnosticStore | null,
    private readonly compareVersions?: CompareVersionsUseCase | null,
    private readonly getEvaluationRun?: GetEvaluationRunUseCase | null,
  ) {}

  async execute(command: AskEviCommand): Promise<EviChatResponse> {
    const conversationId = command.conversationId?.trim() || uuidv4();
    const createdAt = new Date().toISOString();
    const trimmed = command.message.trim();

    if (trimmed === "/clear" || trimmed === "/new") {
      this.memory.delete(conversationId);
      return {
        conversation_id: uuidv4(),
        mode: "heuristic",
        nav_links: [],
        message: {
          role: "assistant",
          created_at: createdAt,
          content: "New session started.",
        },
      };
    }

    if (trimmed === "/help" || trimmed === "/commands") {
      return {
        conversation_id: conversationId,
        mode: "heuristic",
        nav_links: [],
        message: {
          role: "assistant",
          created_at: createdAt,
          content: [
            "**Evi commands**",
            "- `/analyze` — investigate current screen / recent failures / run comparison",
            "- `/clear` — new session",
            "- `/help` — this list",
            "",
            "Or ask naturally: why did this fail, explain regressions between runs, recurring problems, …",
          ].join("\n"),
        },
      };
    }

    const wantsRegression =
      trimmed === "/analyze" &&
      (command.uiContext.route === "test_run.compare" ||
        Boolean(command.uiContext.evaluation_context?.comparison))
        ? true
        : isRegressionQuestion(trimmed) ||
          command.uiContext.route === "test_run.compare";

    if (wantsRegression) {
      const regression = await this.explainRegressionFromContext({
        conversationId,
        createdAt,
        uiContext: command.uiContext,
        message: trimmed,
      });
      if (regression) return regression;
    }

    if (
      command.uiContext.route === "test_run.detail" &&
      command.uiContext.focus?.type === "eval_run" &&
      this.getEvaluationRun &&
      (trimmed === "/analyze" || isRunSummaryQuestion(trimmed))
    ) {
      const brief = await this.summarizeEvalRun({
        conversationId,
        createdAt,
        runId: command.uiContext.focus.id,
        uiContext: command.uiContext,
      });
      if (brief) return brief;
    }

    const llmMessage =
      trimmed === "/analyze"
        ? command.uiContext.route === "test_run.compare" ||
          command.uiContext.evaluation_context?.comparison
          ? [
              "Explain regressions between the compared eval runs.",
              "Call compare_eval_runs with the run ids from UI context.",
              "Summarize success-rate delta, top regressed cases, and next debugging steps.",
            ].join(" ")
          : [
              "Analyze the current project view.",
              "Start with list_recent_traces (do NOT call get_trace without a real id).",
              "Then list_failed_traces and/or cluster_failures if relevant.",
              "Plot latency if there is traffic.",
              "Write a concrete markdown summary: volume, errors, latency outliers, patterns, next steps.",
              "If nothing failed, say the window looks healthy — never reply with only Done.",
            ].join(" ")
        : trimmed;

    const llmResponse = await this.tryLlmAgent({
      ...command,
      message: llmMessage,
      conversationId,
      createdAt,
      onDelta: command.onDelta,
    });
    if (llmResponse) return llmResponse;

    const intent = resolveIntent(llmMessage, command.uiContext);
    const memory = this.memory.get(conversationId) ?? {};
    const focus = resolveFocus(command.uiContext, llmMessage, memory);

    if (intent === "find_recurring") {
      return this.findRecurringInScope({
        conversationId,
        createdAt,
        projectId: command.projectId,
        apiKey: command.apiKey ?? "",
        uiContext: command.uiContext,
      });
    }

    if (intent === "find_similar") {
      return this.findSimilarForFocus({
        conversationId,
        createdAt,
        projectId: command.projectId,
        apiKey: command.apiKey ?? "",
        uiContext: command.uiContext,
        focus,
        memory,
      });
    }

    if (focus?.type === "trace" || focus?.type === "span") {
      return this.diagnoseFocusedTrace({
        conversationId,
        createdAt,
        projectId: command.projectId,
        traceId: (focus.type === "span" ? focus.trace_id : focus.id) as TraceId,
        apiKey: command.apiKey ?? "",
        spanHint: focus.type === "span" ? focus.id : undefined,
      });
    }

    if (
      command.uiContext.route === "observability.logs" &&
      (command.uiContext.selection?.length ?? 0) > 0
    ) {
      return this.findRecurringInScope({
        conversationId,
        createdAt,
        projectId: command.projectId,
        apiKey: command.apiKey ?? "",
        uiContext: command.uiContext,
      });
    }

    return {
      conversation_id: conversationId,
      mode: "heuristic",
      resolved_focus: focus,
      nav_links: [],
      message: {
        role: "assistant",
        created_at: createdAt,
        content: [
          "I can investigate a specific trace, search for similar failures, or scan this log view for recurring problems.",
          "",
          "Configure a project LLM integration to enable full agent mode (think → tools → charts).",
          "",
          "Try:",
          "- `/analyze`",
          "- **Why did this fail?** (on a trace)",
          "- **Is this happening elsewhere?**",
          "- **Do you see any recurring problems here?** (on Logs)",
          "",
          `Current route: \`${command.uiContext.route}\`.`,
        ].join("\n"),
      },
    };
  }

  private async tryLlmAgent(input: {
    projectId: string;
    message: string;
    uiContext: EviCurrentUIContext;
    conversationId: string;
    createdAt: string;
    apiKey?: string;
    history?: Array<{ role: "user" | "assistant"; content: string }>;
    onDelta?: (text: string) => void;
  }): Promise<EviChatResponse | null> {
    if (!this.llmStore) return null;

    let integration;
    try {
      integration = await this.llmStore.defaultForProject(input.projectId);
    } catch {
      return null;
    }
    if (!integration?.enabled) return null;

    let credentials;
    try {
      credentials = await this.llmStore.credentials(integration.id);
    } catch {
      return null;
    }
    if (!credentials.apiKey?.trim()) return null;

    const memory = this.memory.get(input.conversationId) ?? {};
    const history =
      input.history ??
      memory.history ??
      [];

    try {
      const result = await runEviAgentLoop({
        target: {
          provider: integration.provider,
          config: integration.config,
          credentials,
        },
        message: input.message,
        history,
        toolContext: {
          projectId: input.projectId,
          apiKey: input.apiKey ?? "",
          uiContext: input.uiContext,
          getTrace: this.getTrace,
          listTraces: this.listTraces,
          metricStore: this.metricStore,
          diagnosticStore: this.diagnosticStore,
          compareVersions: this.compareVersions,
          getEvaluationRun: this.getEvaluationRun,
        },
        onDelta: input.onDelta,
      });

      this.memory.set(input.conversationId, {
        ...memory,
        history: [
          ...history,
          { role: "user" as const, content: input.message },
          { role: "assistant" as const, content: result.content },
        ].slice(-16),
      });

      return {
        conversation_id: input.conversationId,
        mode: "llm",
        model: result.model,
        nav_links: result.nav_links,
        message: {
          role: "assistant",
          created_at: input.createdAt,
          content: result.content,
          steps: result.steps,
        },
      };
    } catch {
      // Fall through to heuristic path when the configured LLM fails.
      return null;
    }
  }

  private async loadEvaluations(
    projectId: string,
    traceId: string,
  ): Promise<TraceEvaluationSnapshot[]> {
    if (!this.metricStore) return [];
    try {
      const result = await this.metricStore.getResultsForEntity({
        projectId,
        level: "trace",
        entityId: traceId,
      });
      if (!result) return [];
      return [
        {
          level: "trace",
          entityId: result.entityId,
          metrics: result.metrics,
        },
      ];
    } catch {
      // Metric store may be unavailable (JSON-file mode / no PG). Diagnosis still works.
      return [];
    }
  }

  private async diagnoseFocusedTrace(input: {
    conversationId: string;
    createdAt: string;
    projectId: string;
    traceId: TraceId;
    apiKey: string;
    spanHint?: string;
  }): Promise<EviChatResponse> {
    try {
      const trace = await this.getTrace.execute({
        traceId: input.traceId,
        apiKey: input.apiKey,
        projectScoped: true,
      });

      if (trace.projectId !== input.projectId) {
        throw new TraceNotFoundError(input.traceId);
      }

      const evaluations = await this.loadEvaluations(input.projectId, trace.id);
      const diagnosis = diagnoseTrace(trace, evaluations);
      if (input.spanHint) {
        const span = trace.steps.find((step) => step.id === input.spanHint);
        if (span) {
          diagnosis.recommended_next_steps = [
            `Focus started from span "${span.name}" (${span.type}, ${span.latencyMs}ms)`,
            ...diagnosis.recommended_next_steps,
          ];
        }
      }

      const failedMetric = evaluations
        .flatMap((evaluation) => evaluation.metrics)
        .find((metric) => metric.passed === false)?.metric;

      const signature = buildFailureSignature(trace, {
        failureMode: diagnosis.failure_mode,
        failedMetric,
      });
      this.memory.set(input.conversationId, {
        subject: { type: "trace", id: trace.id },
        failureMode: diagnosis.failure_mode,
        signature,
        seedTraceId: trace.id,
      });

      const navLinks: EviNavLink[] = [
        {
          label: "Open trace",
          href: `/dashboard/projects/${input.projectId}/traces/${trace.id}`,
        },
      ];
      for (const item of diagnosis.evidence) {
        if (item.ref.type === "span") {
          navLinks.push({
            label: `Span ${item.ref.id.slice(0, 8)}`,
            href: `/dashboard/projects/${input.projectId}/traces/${trace.id}?spanId=${item.ref.id}`,
          });
        }
      }

      return {
        conversation_id: input.conversationId,
        mode: "heuristic",
        resolved_focus: { type: "trace", id: trace.id },
        nav_links: dedupeNavLinks(navLinks).slice(0, 6),
        message: {
          role: "assistant",
          created_at: input.createdAt,
          content: formatDiagnosisMessage(diagnosis),
          diagnosis,
        },
      };
    } catch (error) {
      if (error instanceof TraceNotFoundError) {
        return {
          conversation_id: input.conversationId,
          mode: "heuristic",
          resolved_focus: { type: "trace", id: input.traceId },
          nav_links: [],
          message: {
            role: "assistant",
            created_at: input.createdAt,
            content: `I couldn't load trace \`${input.traceId}\` in this project. It may have been deleted or you may not have access.`,
          },
        };
      }
      throw error;
    }
  }

  private async findSimilarForFocus(input: {
    conversationId: string;
    createdAt: string;
    projectId: string;
    apiKey: string;
    uiContext: EviCurrentUIContext;
    focus?: EviEntityRef;
    memory: ConversationMemory;
  }): Promise<EviChatResponse> {
    const seedTraceId =
      (input.focus?.type === "trace"
        ? input.focus.id
        : input.focus?.type === "span"
          ? input.focus.trace_id
          : undefined) ?? input.memory.seedTraceId;

    if (!seedTraceId) {
      return {
        conversation_id: input.conversationId,
        mode: "heuristic",
        nav_links: [],
        message: {
          role: "assistant",
          created_at: input.createdAt,
          content:
            "I need a seed failure first. Open a failed trace and ask **Why did this fail?**, then ask if it's happening elsewhere.",
        },
      };
    }

    const seedTrace = await this.getTrace.execute({
      traceId: seedTraceId as TraceId,
      apiKey: input.apiKey,
      projectScoped: true,
    });
    if (seedTrace.projectId !== input.projectId) {
      throw new TraceNotFoundError(seedTraceId as TraceId);
    }

    const signature =
      input.memory.signature ??
      buildFailureSignature(seedTrace, {
        failureMode: input.memory.failureMode,
      });

    const since = resolveSince(input.uiContext);
    const candidates = await this.listTraces.execute({
      apiKey: input.apiKey,
      filter: {
        projectId: input.projectId,
        projectScoped: true,
        since,
        limit: 200,
      },
    });

    const matches = findSimilarFailures({
      seed: signature,
      candidates,
      excludeTraceId: seedTrace.id,
      limit: 20,
    });
    const sessions = new Set(matches.map((match) => match.conversationId));

    this.memory.set(input.conversationId, {
      ...input.memory,
      subject: { type: "trace", id: seedTrace.id },
      signature,
      seedTraceId: seedTrace.id,
    });

    const lines = [
      `Found **${matches.length}** similar failure(s) in the current window (scanned ${candidates.length} traces).`,
      `Affected sessions: **${sessions.size}**.`,
      "",
      `Seed signature: \`${signature.dominant_failure_mode}\` / tool=${signature.failed_tool_name ?? "—"} / error=${signature.error_hash ?? "—"}`,
    ];
    if (matches.length === 0) {
      lines.push("", "No matching failures yet. Try widening the time range on Logs.");
    } else {
      lines.push("", "**Sample matches:**");
      for (const match of matches.slice(0, 8)) {
        lines.push(
          `- \`${match.traceId}\` · ${match.status} · ${match.latencyMs}ms · ${match.startedAt}`,
        );
      }
    }

    return {
      conversation_id: input.conversationId,
      mode: "heuristic",
      resolved_focus: { type: "trace", id: seedTrace.id },
      nav_links: matches.slice(0, 5).map((match) => ({
        label: `Trace ${match.traceId.slice(0, 8)}`,
        href: `/dashboard/projects/${input.projectId}/traces/${match.traceId}`,
      })),
      message: {
        role: "assistant",
        created_at: input.createdAt,
        content: lines.join("\n"),
        diagnosis: {
          what_happened: `Similar-failure search for seed trace ${seedTrace.id}.`,
          likely_cause: `${matches.length} traces share the failure signature.`,
          confidence: matches.length > 0 ? "strong" : "possible",
          failure_mode: signature.dominant_failure_mode,
          evidence: matches.slice(0, 5).map((match, index) => ({
            id: `sim-${index + 1}`,
            kind: "trace" as const,
            ref: { type: "trace" as const, id: match.traceId },
            summary: `Similar failure ${match.traceId} (${match.status})`,
            confidence: "strong" as const,
          })),
          unknowns: [],
          recommended_next_steps: [
            "Open a sample match and compare span trees",
            "Promote this pattern into Diagnostics once clustering ships",
          ],
        },
      },
    };
  }

  private async findRecurringInScope(input: {
    conversationId: string;
    createdAt: string;
    projectId: string;
    apiKey: string;
    uiContext: EviCurrentUIContext;
  }): Promise<EviChatResponse> {
    const since = resolveSince(input.uiContext);
    const selectionIds = new Set(
      (input.uiContext.selection ?? [])
        .filter((entity) => entity.type === "trace")
        .map((entity) => entity.id),
    );

    const candidates = await this.listTraces.execute({
      apiKey: input.apiKey,
      filter: {
        projectId: input.projectId,
        projectScoped: true,
        since,
        limit: 200,
      },
    });

    const scoped =
      selectionIds.size > 0
        ? candidates.filter((trace) => selectionIds.has(trace.id))
        : candidates;

    const clusters = clusterFailures({
      traces: scoped,
      minClusterSize: scoped.length >= 5 ? 2 : 1,
      limit: 8,
    });

    if (clusters.length === 0) {
      return {
        conversation_id: input.conversationId,
        mode: "heuristic",
        nav_links: [],
        message: {
          role: "assistant",
          created_at: input.createdAt,
          content: `Scanned **${scoped.length}** traces in this log scope and found no recurring failure clusters.`,
        },
      };
    }

    const lines = [
      `Scanned **${scoped.length}** traces in this log scope.`,
      `Found **${clusters.length}** recurring failure cluster(s):`,
      "",
    ];
    for (const cluster of clusters) {
      lines.push(
        `- **${cluster.count}×** \`${cluster.signature.dominant_failure_mode}\` · tool=${cluster.signature.failed_tool_name ?? "—"} · sessions=${cluster.affectedSessions}`,
      );
    }

    const top = clusters[0]!;
    this.memory.set(input.conversationId, {
      signature: top.signature,
      failureMode: top.signature.dominant_failure_mode,
      seedTraceId: top.sampleTraceIds[0],
      subject: top.sampleTraceIds[0]
        ? { type: "trace", id: top.sampleTraceIds[0] }
        : undefined,
    });

    return {
      conversation_id: input.conversationId,
      mode: "heuristic",
      nav_links: top.sampleTraceIds.slice(0, 5).map((traceId) => ({
        label: `Trace ${traceId.slice(0, 8)}`,
        href: `/dashboard/projects/${input.projectId}/traces/${traceId}`,
      })),
      message: {
        role: "assistant",
        created_at: input.createdAt,
        content: lines.join("\n"),
        diagnosis: {
          what_happened: "Recurring failure scan over the current Logs filters/selection.",
          likely_cause: `Dominant cluster: ${top.signature.dominant_failure_mode} (${top.count} occurrences).`,
          confidence: top.count >= 3 ? "strong" : "possible",
          failure_mode: top.signature.dominant_failure_mode,
          evidence: top.sampleTraceIds.slice(0, 5).map((traceId, index) => ({
            id: `cluster-${index + 1}`,
            kind: "trace" as const,
            ref: { type: "trace" as const, id: traceId },
            summary: `Cluster sample ${traceId}`,
            confidence: "strong" as const,
          })),
          unknowns: [],
          recommended_next_steps: [
            "Open a sample trace from the top cluster",
            "Ask Evi why that sample failed",
          ],
        },
      },
    };
  }

  private async explainRegressionFromContext(input: {
    conversationId: string;
    createdAt: string;
    uiContext: EviCurrentUIContext;
    message: string;
  }): Promise<EviChatResponse | null> {
    if (!this.compareVersions) return null;
    const ids = resolveComparisonIds(input.uiContext, input.message);
    if (!ids) return null;

    try {
      const comparison = await this.compareVersions.execute({
        runIdA: ids.runIdA as EvaluationRunId,
        runIdB: ids.runIdB as EvaluationRunId,
      });
      const explained = explainEvalRegression(comparison);
      const projectId = input.uiContext.project_id;
      return {
        conversation_id: input.conversationId,
        mode: "heuristic",
        resolved_focus: { type: "eval_run", id: ids.runIdB },
        nav_links: [
          {
            label: `Run A ${ids.runIdA.slice(0, 8)}`,
            href: `/dashboard/projects/${projectId}/test-runs?runId=${ids.runIdA}`,
          },
          {
            label: `Run B ${ids.runIdB.slice(0, 8)}`,
            href: `/dashboard/projects/${projectId}/test-runs?runId=${ids.runIdB}`,
          },
          ...explained.topRegressions.slice(0, 4).map((item) => ({
            label: `Case ${item.caseId ?? item.exampleId.slice(0, 8)}`,
            href: `/dashboard/projects/${projectId}/test-runs?runId=${ids.runIdB}&exampleId=${item.exampleId}`,
          })),
        ],
        message: {
          role: "assistant",
          created_at: input.createdAt,
          content: explained.message,
          diagnosis: explained.diagnosis,
        },
      };
    } catch {
      return null;
    }
  }

  private async summarizeEvalRun(input: {
    conversationId: string;
    createdAt: string;
    runId: string;
    uiContext: EviCurrentUIContext;
  }): Promise<EviChatResponse | null> {
    if (!this.getEvaluationRun) return null;
    try {
      const run = await this.getEvaluationRun.execute(
        input.runId as EvaluationRunId,
      );
      return {
        conversation_id: input.conversationId,
        mode: "heuristic",
        resolved_focus: { type: "eval_run", id: run.id },
        nav_links: [
          {
            label: "Open test runs",
            href: `/dashboard/projects/${input.uiContext.project_id}/test-runs?runId=${run.id}`,
          },
        ],
        message: {
          role: "assistant",
          created_at: input.createdAt,
          content: formatEvalRunBrief({
            runId: run.id,
            agentVersion: run.agentVersion,
            status: run.status,
            datasetId: run.datasetId,
            metricNames: input.uiContext.evaluation_context?.metric_names,
            completedAt: run.completedAt?.toISOString() ?? null,
          }),
        },
      };
    } catch {
      return null;
    }
  }
}

function isRegressionQuestion(message: string): boolean {
  return /regress|compar(e|ison)|worse|delta|between\s+runs|a\s*vs\s*b|success\s*rate/.test(
    message.toLowerCase(),
  );
}

function isRunSummaryQuestion(message: string): boolean {
  return /summar|how\s+did|pass\s*rate|this\s+run|eval\s+run/.test(
    message.toLowerCase(),
  );
}

function resolveComparisonIds(
  uiContext: EviCurrentUIContext,
  message: string,
): { runIdA: string; runIdB: string } | null {
  const fromContext = uiContext.evaluation_context?.comparison;
  if (fromContext?.run_id_a && fromContext.run_id_b) {
    return { runIdA: fromContext.run_id_a, runIdB: fromContext.run_id_b };
  }
  const match = message.match(
    /runIdA[=:\s]+([a-zA-Z0-9_-]+).*runIdB[=:\s]+([a-zA-Z0-9_-]+)/i,
  );
  if (match?.[1] && match[2]) {
    return { runIdA: match[1], runIdB: match[2] };
  }
  return null;
}

function resolveIntent(message: string, uiContext: EviCurrentUIContext): EviIntent {
  const text = message.toLowerCase();
  if (
    /else\s*where|happening\s+(elsewhere|to\s+other|again)|similar\s+fail|other\s+traces|same\s+problem/.test(
      text,
    )
  ) {
    return "find_similar";
  }
  if (
    /recurring|any\s+pattern|problems\s+here|common\s+fail|cluster/.test(text) ||
    (uiContext.route === "observability.logs" &&
      /what('s| is)?\s+wrong|see\s+any/.test(text))
  ) {
    return "find_recurring";
  }
  if (/why|fail|slow|walk\s+me|what\s+happened|diagnos|explain/.test(text)) {
    return "diagnose_focus";
  }
  return "help";
}

function resolveFocus(
  uiContext: EviCurrentUIContext,
  message: string,
  memory: ConversationMemory,
): EviEntityRef | undefined {
  if (uiContext.focus) return uiContext.focus;

  const selection = uiContext.selection?.[0];
  if (selection) return selection;

  const traceMatch = message.match(
    /\b(?:trace[_-]?id|trace)\s*[:=]?\s*([0-9a-f-]{8,})\b/i,
  );
  if (traceMatch?.[1]) {
    return { type: "trace", id: traceMatch[1] };
  }

  return memory.subject;
}

function resolveSince(uiContext: EviCurrentUIContext): Date | undefined {
  if (uiContext.time_range?.from) {
    const parsed = Date.parse(uiContext.time_range.from);
    if (!Number.isNaN(parsed)) return new Date(parsed);
  }
  // Default cross-trace window: last 7 days
  return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
}

function dedupeNavLinks(links: EviNavLink[]): EviNavLink[] {
  const seen = new Set<string>();
  const out: EviNavLink[] = [];
  for (const link of links) {
    if (seen.has(link.href)) continue;
    seen.add(link.href);
    out.push(link);
  }
  return out;
}
