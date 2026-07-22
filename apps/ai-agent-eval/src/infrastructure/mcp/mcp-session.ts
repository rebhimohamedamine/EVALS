import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createMcpServer } from "./mcp-server";
import type { McpUseCases } from "./tools/deps";

type SessionEntry = {
  transport: WebStandardStreamableHTTPServerTransport;
  mcpServer: McpServer;
};

const sessions = new Map<string, SessionEntry>();

function allowedOrigins(): string[] {
  const configured = process.env["MCP_ALLOWED_ORIGINS"]?.trim();
  if (configured) return configured.split(",").map((origin) => origin.trim());
  return [
    "http://localhost:3001",
    "http://127.0.0.1:3001",
    "http://localhost:4097",
    "http://127.0.0.1:4097",
  ];
}

async function createSession(
  useCases: McpUseCases,
  apiKey: string,
): Promise<SessionEntry> {
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: () => crypto.randomUUID(),
    allowedOrigins: allowedOrigins(),
    enableDnsRebindingProtection: true,
    onsessionclosed: (id: string) => {
      sessions.delete(id);
    },
  });
  // Every tool call within this session runs as the apiKey that opened it.
  const mcpServer = createMcpServer({ useCases, apiKey });
  await mcpServer.connect(transport);
  return { transport, mcpServer };
}

function isInitializeRequest(request: Request): Promise<boolean> {
  if (request.method !== "POST") return Promise.resolve(false);
  return request
    .clone()
    .json()
    .then((body) => {
      const messages = Array.isArray(body) ? body : [body];
      return messages.some(
        (message: { method?: string }) => message?.method === "initialize",
      );
    })
    .catch(() => false);
}

export async function handleMcpRequest(
  request: Request,
  useCases: McpUseCases,
  apiKey: string,
): Promise<Response> {
  const sessionId = request.headers.get("mcp-session-id");
  const existing = sessionId ? sessions.get(sessionId) : undefined;

  if (existing) {
    const parsedBody =
      request.method === "POST"
        ? await request.json().catch(() => undefined)
        : undefined;
    return existing.transport.handleRequest(request, { parsedBody });
  }

  if (!(await isInitializeRequest(request))) {
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Bad Request: Server not initialized" },
        id: null,
      }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const entry = await createSession(useCases, apiKey);
  const parsedBody = await request.json().catch(() => undefined);
  const response = await entry.transport.handleRequest(request, { parsedBody });
  if (entry.transport.sessionId) sessions.set(entry.transport.sessionId, entry);
  return response;
}
