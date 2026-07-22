import { Hono } from "hono";
import type { AuthVariables } from "../http/auth.middleware";
import { handleMcpRequest } from "./mcp-session";
import type { McpUseCases } from "./tools/deps";

export function createMcpRoutes(useCases: McpUseCases) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.all("/", async (c) => handleMcpRequest(c.req.raw, useCases, c.get("apiKey")));

  return app;
}
