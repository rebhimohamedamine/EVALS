import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DatasetId, EvaluationRunId } from "../../../domain/evaluation";
import {
  SPAN_METRICS,
  TRACE_METRICS,
  SESSION_METRICS,
} from "../../../domain/evaluation";
import { MetricRegistry } from "../../../domain/registries/metric.registry";
import { MetricPackRegistry } from "../../../domain/registries/metric-pack.registry";
import { averageMetricsByName } from "../metric-averages";
import { errorContent, errorMessage, jsonContent } from "../content";
import { authorizeDataset, getAuthorizedRun } from "./authorize";
import type { McpToolDeps } from "./deps";

function pctDelta(before: number, after: number): number | null {
  if (before === 0) return null;
  return Math.round(((after - before) / Math.abs(before)) * 1000) / 10;
}

export function registerMetricTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    "list_metrics",
    {
      title: "List evaluation metrics",
      description:
        "List registered evaluation metrics and metric packs (e.g. 'sql', 'sql-fine-grained', 'agent', 'chart', 'safety'), plus the span/trace/session metric names (e.g. faithfulness, relevance, agentic_planning_quality, session_satisfaction_proxy) — these run via LLM-judge/trace-evidence scoring in domain/evaluation.ts rather than the pack registry, so they're listed separately, not inside `packs`. Call this before referencing a metric name anywhere else — this is the source of truth, not the metric's plain-English concept.",
      inputSchema: z.object({
        pack: z
          .string()
          .optional()
          .describe("Only return metrics belonging to this pack id"),
      }),
    },
    async (args) => {
      const packs = MetricPackRegistry.list();

      if (args.pack) {
        const pack = MetricPackRegistry.get(args.pack);
        if (!pack) {
          return errorContent(
            `Unknown metric pack "${args.pack}". Known packs: ${packs.map((p) => p.id).join(", ")}`,
          );
        }
        const metrics = pack.metrics.map(
          (id) => MetricRegistry.get(id) ?? { id, name: id },
        );
        return jsonContent({ pack: pack.id, metrics });
      }

      return jsonContent({
        metrics: MetricRegistry.list(),
        packs,
        judgeCategoryMetrics: {
          span: SPAN_METRICS,
          trace: TRACE_METRICS,
          session: SESSION_METRICS,
        },
      });
    },
  );

  server.registerTool(
    "compare_metrics",
    {
      title: "Compare specific metrics across runs",
      description:
        "Compare one or more named metrics (any category — sql/chart/tool/overall/span/trace/session) across 2-5 runs, which may belong to different datasets. Unlike compare_runs (fixed 7-metric pairwise diff), this compares whichever individual metric names you name. The first runId is the baseline.",
      inputSchema: z.object({
        runIds: z.array(z.string()).min(2).max(5),
        metrics: z
          .array(z.string())
          .optional()
          .describe("Only compare these metric names; defaults to every metric present in the baseline run"),
      }),
    },
    async (args) => {
      try {
        const runs = await Promise.all(
          args.runIds.map(async (id) => {
            const runId = id as EvaluationRunId;
            const run = await getAuthorizedRun(deps, runId);
            const results = await deps.useCases.listEvaluationResults.execute(runId);
            return { runId, agentVersion: run.agentVersion, averages: averageMetricsByName(results) };
          }),
        );

        const [baseline, ...compared] = runs;
        if (!baseline) return errorContent("No runs to compare.");

        const metricNames = args.metrics ?? Object.keys(baseline.averages);

        const deltas = metricNames.map((metric) => ({
          metric,
          baseline: { runId: baseline.runId, value: baseline.averages[metric] ?? null },
          compared: compared.map((run) => {
            const value = run.averages[metric] ?? null;
            const baseValue = baseline.averages[metric] ?? null;
            const delta = baseValue !== null && value !== null ? value - baseValue : null;
            return {
              runId: run.runId,
              value,
              delta,
              deltaPct: baseValue !== null && value !== null ? pctDelta(baseValue, value) : null,
            };
          }),
        }));

        return jsonContent({
          runs: runs.map(({ runId, agentVersion, averages }) => ({
            runId,
            agentVersion,
            metricAverages: args.metrics
              ? Object.fromEntries(args.metrics.map((metric) => [metric, averages[metric] ?? null]))
              : averages,
          })),
          deltas,
        });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "metric_history",
    {
      title: "Metric history",
      description:
        "Trend of one metric across every run of a dataset, oldest to newest — the regression trendline. Optionally scope to one agentVersion.",
      inputSchema: z.object({
        datasetId: z.string(),
        metric: z.string(),
        agentVersion: z.string().optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Most recent N runs to include (default 20)"),
      }),
    },
    async (args) => {
      try {
        const datasetId = args.datasetId as DatasetId;
        await authorizeDataset(deps, datasetId);

        const allRuns = await deps.useCases.listEvaluationRuns.execute({ datasetId });
        const runs = allRuns
          .filter((run) => !args.agentVersion || run.agentVersion === args.agentVersion)
          .filter((run) => run.status === "completed")
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .slice(-(args.limit ?? 20));

        const points = await Promise.all(
          runs.map(async (run) => {
            const results = await deps.useCases.listEvaluationResults.execute(run.id);
            const value = averageMetricsByName(results)[args.metric] ?? null;
            return {
              runId: run.id,
              agentVersion: run.agentVersion,
              createdAt: run.createdAt,
              value,
            };
          }),
        );

        return jsonContent({ datasetId, metric: args.metric, points });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );
}
