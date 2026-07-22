import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerRunTools } from "./tools/runs.tools";
import { registerTraceTools } from "./tools/traces.tools";
import { registerMetricTools } from "./tools/metrics.tools";
import { registerCaseTools } from "./tools/cases.tools";
import type { McpToolDeps } from "./tools/deps";

export function createMcpServer(deps: McpToolDeps): McpServer {
  const server = new McpServer(
    { name: "qwery-eval", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  registerRunTools(server, deps);
  registerTraceTools(server, deps);
  registerMetricTools(server);
  registerCaseTools(server, deps);

  return server;
}
