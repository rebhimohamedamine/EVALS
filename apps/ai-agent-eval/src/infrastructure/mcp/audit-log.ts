import { getLogger } from "../../lib/logger";
import { apiKeyIdForSecret } from "../queue/api-key-reference";
import type { McpToolDeps } from "./tools/deps";

export type McpWriteActionStatus = "preview" | "executed" | "error";

/** One structured log line per write-tool call — the audit trail for anything MCP mutates. */
export async function logMcpWriteAction(
  deps: McpToolDeps,
  tool: string,
  status: McpWriteActionStatus,
  fields: Record<string, unknown> = {},
): Promise<void> {
  const logger = await getLogger();
  logger.info(
    { apiKeyId: apiKeyIdForSecret(deps.apiKey), tool, status, ...fields },
    "[mcp] write tool invoked",
  );
}
