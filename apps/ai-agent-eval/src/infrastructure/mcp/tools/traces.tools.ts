import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Trace, TraceId } from "../../../domain/trace";
import { buildExecutionTree } from "../execution-tree";
import { errorContent, errorMessage, jsonContent } from "../content";
import type { McpToolDeps } from "./deps";

const traceStatusSchema = z.enum(["running", "completed", "failed"]);

const listTracesInputShape = {
  projectId: z.string().optional(),
  conversationId: z.string().optional(),
  status: traceStatusSchema.optional(),
  since: z
    .string()
    .datetime()
    .optional()
    .describe("ISO timestamp — only traces started at or after this time"),
  limit: z.number().int().min(1).max(200).optional(),
};

function toTraceSummary(trace: Trace) {
  return {
    id: trace.id,
    projectId: trace.projectId,
    conversationId: trace.conversationId,
    agentVersion: trace.agentVersion,
    modelName: trace.modelName,
    status: trace.status,
    error: trace.error,
    stepCount: trace.steps.length,
    totalLatencyMs: trace.totalLatencyMs,
    startedAt: trace.startedAt,
    endedAt: trace.endedAt,
  };
}

export function registerTraceTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    "list_traces",
    {
      title: "List traces",
      description:
        "List agent execution traces, optionally filtered by project, conversation, status, or start time.",
      inputSchema: z.object(listTracesInputShape),
    },
    async (args) => {
      try {
        const traces = await deps.useCases.listTraces.execute({
          apiKey: deps.apiKey,
          filter: {
            projectId: args.projectId,
            conversationId: args.conversationId,
            status: args.status,
            since: args.since ? new Date(args.since) : undefined,
            limit: args.limit ?? 20,
          },
        });
        return jsonContent({ traces: traces.map(toTraceSummary) });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "list_failed_traces",
    {
      title: "List failed traces",
      description:
        "Shortcut for list_traces with status=failed — the first tool to reach for when asked what's broken.",
      inputSchema: z.object({
        projectId: listTracesInputShape.projectId,
        since: listTracesInputShape.since,
        limit: listTracesInputShape.limit,
      }),
    },
    async (args) => {
      try {
        const traces = await deps.useCases.listTraces.execute({
          apiKey: deps.apiKey,
          filter: {
            projectId: args.projectId,
            status: "failed",
            since: args.since ? new Date(args.since) : undefined,
            limit: args.limit ?? 20,
          },
        });
        return jsonContent({ traces: traces.map(toTraceSummary) });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "get_trace",
    {
      title: "Get trace",
      description:
        "Get one trace with its full flat step list, including each step's parentId for nesting.",
      inputSchema: z.object({ traceId: z.string() }),
    },
    async (args) => {
      try {
        const trace = await deps.useCases.getTrace.execute({
          traceId: args.traceId as TraceId,
          apiKey: deps.apiKey,
        });
        return jsonContent({ trace });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "get_execution_tree",
    {
      title: "Get execution tree",
      description:
        "Get a trace reshaped into a nested execution tree (parent/child spans) with self-latency computed per node — use this to find the slowest or failing step, not get_trace's flat list.",
      inputSchema: z.object({ traceId: z.string() }),
    },
    async (args) => {
      try {
        const trace = await deps.useCases.getTrace.execute({
          traceId: args.traceId as TraceId,
          apiKey: deps.apiKey,
        });
        return jsonContent({
          traceId: trace.id,
          roots: buildExecutionTree(trace.steps),
        });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "search_traces",
    {
      title: "Search traces",
      description:
        "Substring search (case-insensitive) over a trace's input, output, and metadata — e.g. find the trace where the agent queried a specific table. Scans within the projectId/status/since window, so narrow that window on large projects.",
      inputSchema: z.object({
        projectId: listTracesInputShape.projectId,
        query: z.string().min(1),
        status: listTracesInputShape.status,
        since: listTracesInputShape.since,
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Max matches to return (default 20)"),
        scanLimit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("Max traces to scan before matching (default 200)"),
      }),
    },
    async (args) => {
      try {
        const candidates = await deps.useCases.listTraces.execute({
          apiKey: deps.apiKey,
          filter: {
            projectId: args.projectId,
            status: args.status,
            since: args.since ? new Date(args.since) : undefined,
            limit: args.scanLimit ?? 200,
          },
        });

        const needle = args.query.toLowerCase();
        const matches = candidates.filter((trace) => {
          const haystack = [
            JSON.stringify(trace.input),
            JSON.stringify(trace.output),
            JSON.stringify(trace.metadata),
          ]
            .join(" ")
            .toLowerCase();
          return haystack.includes(needle);
        });

        return jsonContent({
          scannedCount: candidates.length,
          matchedCount: matches.length,
          traces: matches.slice(0, args.limit ?? 20).map(toTraceSummary),
        });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );
}
