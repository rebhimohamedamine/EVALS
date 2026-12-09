import { v4 as uuidv4 } from "uuid";
import type {
  DiagnosticIssue,
  DiagnosticScan,
  DiagnosticSeverity,
} from "../../domain/diagnostic";
import type { Trace } from "../../domain/trace";
import type { TraceId } from "../../domain/trace";
import type { ListTracesUseCase } from "../use-cases/list-traces.use-case";
import type { GetTraceUseCase } from "../use-cases/get-trace.use-case";
import type { DiagnosticStore } from "../../infrastructure/persistence/diagnostic.store";
import type { LLMJudgeIntegrationStore } from "../../infrastructure/persistence/llm-judge-integration.store";
import {
  clusterFailures,
  type FailureCluster,
} from "../evi/failure-signature";
import { diagnoseTrace } from "../evi/diagnose-trace";
import {
  completePromptOptimizationChat,
  type PromptOptimizationLlmTarget,
} from "../prompt-optimization-llm";

const WINDOW_MS = 24 * 60 * 60 * 1000;
const TRACE_LIMIT = 200;

function severityFor(cluster: FailureCluster): DiagnosticSeverity {
  if (cluster.count >= 20 || cluster.affectedSessions >= 10) return "critical";
  if (cluster.count >= 5) return "high";
  if (cluster.count >= 2) return "medium";
  return "low";
}

function heuristicNarrative(cluster: FailureCluster, samples: Trace[]) {
  const mode = cluster.signature.dominant_failure_mode;
  const tool = cluster.signature.failed_tool_name;
  const error = cluster.signature.error_hash;
  const title = tool
    ? `Recurring ${mode} on tool "${tool}"`
    : `Recurring ${mode}`;
  const summary = [
    `Seen **${cluster.count}** time(s) across **${cluster.affectedSessions}** session(s) in the scan window.`,
    error ? `Normalized error signature: \`${error}\`.` : null,
    samples[0]?.error ? `Latest sample error: ${samples[0].error}` : null,
  ]
    .filter(Boolean)
    .join(" ");
  const rootCause = [
    `Failure mode \`${mode}\` repeats with a matching signature.`,
    tool ? `Tool involved: \`${tool}\`.` : null,
  ]
    .filter(Boolean)
    .join(" ");
  const suggestedFix = [
    "Open a sample trace and inspect the failing span.",
    "Compare inputs across sample traces for the shared bad argument/pattern.",
    "Ask Evi on a sample for a deeper evidence-backed walkthrough.",
  ].join(" ");
  return { title, summary, rootCause, suggestedFix };
}

async function llmNarrative(params: {
  target: PromptOptimizationLlmTarget;
  cluster: FailureCluster;
  samples: Trace[];
  fallback: ReturnType<typeof heuristicNarrative>;
}): Promise<ReturnType<typeof heuristicNarrative>> {
  const payload = {
    failureMode: params.cluster.signature.dominant_failure_mode,
    tool: params.cluster.signature.failed_tool_name,
    error: params.cluster.signature.error_hash,
    count: params.cluster.count,
    sessions: params.cluster.affectedSessions,
    samples: params.samples.slice(0, 3).map((trace) => ({
      id: trace.id,
      error: trace.error,
      status: trace.status,
      latencyMs: trace.totalLatencyMs,
      steps: trace.steps
        .filter((step) => step.error)
        .slice(0, 5)
        .map((step) => ({
          type: step.type,
          name: step.name,
          error: step.error,
        })),
    })),
  };

  try {
    const raw = await completePromptOptimizationChat(params.target, [
      {
        role: "system",
        content: [
          "You write short diagnostic issue narratives for an observability product.",
          "Return ONLY JSON: {\"title\":\"...\",\"summary\":\"...\",\"rootCause\":\"...\",\"suggestedFix\":\"...\"}.",
          "No code edits. No markdown fences. Keep each field under 280 chars.",
        ].join(" "),
      },
      {
        role: "user",
        content: `Write an issue narrative for this recurring failure cluster:\n${JSON.stringify(payload)}`,
      },
    ]);
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return params.fallback;
    const parsed = JSON.parse(match[0]) as Record<string, unknown>;
    return {
      title:
        typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title.trim()
          : params.fallback.title,
      summary:
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : params.fallback.summary,
      rootCause:
        typeof parsed.rootCause === "string" && parsed.rootCause.trim()
          ? parsed.rootCause.trim()
          : params.fallback.rootCause,
      suggestedFix:
        typeof parsed.suggestedFix === "string" && parsed.suggestedFix.trim()
          ? parsed.suggestedFix.trim()
          : params.fallback.suggestedFix,
    };
  } catch {
    return params.fallback;
  }
}

export class RunDiagnosticScanUseCase {
  constructor(
    private readonly store: DiagnosticStore,
    private readonly listTraces: ListTracesUseCase,
    private readonly getTrace: GetTraceUseCase,
    private readonly llmStore?: LLMJudgeIntegrationStore | null,
  ) {}

  async execute(input: {
    projectId: string;
    apiKey?: string;
  }): Promise<{ scan: DiagnosticScan; issues: DiagnosticIssue[] }> {
    const windowTo = new Date();
    const windowFrom = new Date(windowTo.getTime() - WINDOW_MS);
    const scan = await this.store.createScan({
      projectId: input.projectId,
      windowFrom: windowFrom.toISOString(),
      windowTo: windowTo.toISOString(),
    });

    await this.store.updateScan(scan.id, { status: "running" });

    try {
      const traces = await this.listTraces.execute({
        apiKey: input.apiKey ?? "",
        filter: {
          projectId: input.projectId,
          projectScoped: true,
          since: windowFrom,
          limit: TRACE_LIMIT,
        },
      });

      const clusters = clusterFailures({
        traces,
        minClusterSize: 2,
        limit: 25,
      });

      let llmTarget: PromptOptimizationLlmTarget | null = null;
      if (this.llmStore) {
        try {
          const integration = await this.llmStore.defaultForProject(
            input.projectId,
          );
          if (integration?.enabled) {
            const credentials = await this.llmStore.credentials(integration.id);
            if (credentials.apiKey?.trim()) {
              llmTarget = {
                provider: integration.provider,
                config: integration.config,
                credentials,
              };
            }
          }
        } catch {
          llmTarget = null;
        }
      }

      const issues: DiagnosticIssue[] = [];
      for (const cluster of clusters) {
        const samples: Trace[] = [];
        for (const sampleId of cluster.sampleTraceIds.slice(0, 3)) {
          try {
            const trace = await this.getTrace.execute({
              traceId: sampleId as TraceId,
              apiKey: input.apiKey ?? "",
              projectScoped: true,
            });
            if (trace.projectId === input.projectId) samples.push(trace);
          } catch {
            // skip missing samples
          }
        }

        // Enrich failure mode from first sample when still unknown.
        if (
          samples[0] &&
          cluster.signature.dominant_failure_mode === "unknown"
        ) {
          const diagnosis = diagnoseTrace(samples[0]);
          cluster.signature.dominant_failure_mode =
            diagnosis.failure_mode ?? cluster.signature.dominant_failure_mode;
        }

        const fallback = heuristicNarrative(cluster, samples);
        const narrative = llmTarget
          ? await llmNarrative({
              target: llmTarget,
              cluster,
              samples,
              fallback,
            })
          : fallback;

        const existing = await this.store.findIssueBySignature(
          input.projectId,
          cluster.key,
        );
        const now = new Date().toISOString();
        const issue: DiagnosticIssue = {
          id: existing?.id ?? uuidv4(),
          projectId: input.projectId,
          signatureKey: cluster.key,
          title: narrative.title,
          summary: narrative.summary,
          rootCause: narrative.rootCause,
          suggestedFix: narrative.suggestedFix,
          severity: severityFor(cluster),
          status: "open",
          failureMode: cluster.signature.dominant_failure_mode,
          occurrenceCount: (existing?.occurrenceCount ?? 0) + cluster.count,
          lastScanCount: cluster.count,
          affectedSessions: Math.max(
            existing?.affectedSessions ?? 0,
            cluster.affectedSessions,
          ),
          sampleTraceIds: cluster.sampleTraceIds.slice(0, 8),
          firstSeenAt: existing?.firstSeenAt ?? now,
          lastSeenAt: now,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        issues.push(await this.store.upsertIssue(issue));
      }

      const completedAt = new Date().toISOString();
      await this.store.updateScan(scan.id, {
        status: "completed",
        tracesScanned: traces.length,
        issuesUpserted: issues.length,
        completedAt,
      });

      const settings = await this.store.getSettings(input.projectId);
      if (!settings.enabled) {
        await this.store.upsertSettings({
          projectId: input.projectId,
          enabled: true,
          dailyEnabled: true,
        });
      }

      return {
        scan: {
          ...scan,
          status: "completed",
          tracesScanned: traces.length,
          issuesUpserted: issues.length,
          completedAt,
        },
        issues,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Scan failed";
      await this.store.updateScan(scan.id, {
        status: "failed",
        error: message,
        completedAt: new Date().toISOString(),
      });
      throw error;
    }
  }
}
