export type EvalCredentialInput = {
  apiKey: string;
  projectId?: string | null;
  baseUrl?: string | null;
};

export type EvalMcpConfig = {
  mcpServers: {
    evals: {
      url: string;
      headers: {
        Authorization: string;
      };
    };
  };
};

const DEFAULT_BASE_URL = "http://localhost:4097";

function normalizeBaseUrl(baseUrl?: string | null): string {
  const raw = baseUrl?.trim() || DEFAULT_BASE_URL;
  return raw.replace(/\/+$/, "");
}

/** `.env` block for integrator clients (SDK, CI, agents). */
export function buildEvalEnv(input: EvalCredentialInput): string {
  const lines = [
    `EVAL_API_KEY="${input.apiKey}"`,
    `EVAL_PROJECT_ID="${input.projectId?.trim() || "<your-project-slug>"}"`,
    `EVAL_BASE_URL="${normalizeBaseUrl(input.baseUrl)}"`,
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * Cursor / VS Code style MCP config for the HTTP `/mcp` endpoint.
 * Auth is Bearer EVAL_API_KEY — same key as the SDK.
 */
export function buildMcpJson(input: EvalCredentialInput): EvalMcpConfig {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  return {
    mcpServers: {
      evals: {
        url: `${baseUrl}/mcp`,
        headers: {
          Authorization: `Bearer ${input.apiKey}`,
        },
      },
    },
  };
}

export function buildMcpJsonString(input: EvalCredentialInput, space = 2): string {
  return `${JSON.stringify(buildMcpJson(input), null, space)}\n`;
}
