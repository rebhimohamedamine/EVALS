import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MetricRegistry } from "../../../domain/registries/metric.registry";
import { MetricPackRegistry } from "../../../domain/registries/metric-pack.registry";
import { errorContent, jsonContent } from "../content";

export function registerMetricTools(server: McpServer): void {
  server.registerTool(
    "list_metrics",
    {
      title: "List evaluation metrics",
      description:
        "List registered evaluation metrics and metric packs (e.g. 'sql', 'sql-fine-grained', 'agent', 'chart', 'safety'). Call this before referencing a metric name anywhere else — the registry is the source of truth, not the metric's plain-English concept.",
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

      return jsonContent({ metrics: MetricRegistry.list(), packs });
    },
  );
}
