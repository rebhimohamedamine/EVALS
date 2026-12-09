import type {
  AgentExecutorPort,
  AgentResponse,
} from "../../domain/ports/agent-executor.port";
import type { NoCodePipelineRepository } from "../persistence/nocode-pipeline.repository";
import type { EvalConnectorId } from "../../domain/nocode-pipeline";

function renderTemplate(template: unknown, values: Record<string, unknown>): unknown {
  if (typeof template === "string") {
    return template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_, key: string) => {
      const value = key.split(".").reduce<unknown>((current, part) => {
        if (!current || typeof current !== "object") return undefined;
        return (current as Record<string, unknown>)[part];
      }, values);
      if (typeof value === "string") return value;
      if (value === null || value === undefined) return "";
      return JSON.stringify(value);
    });
  }
  if (Array.isArray(template)) {
    return template.map((value) => renderTemplate(value, values));
  }
  if (template && typeof template === "object") {
    return Object.fromEntries(
      Object.entries(template as Record<string, unknown>).map(([key, value]) => [
        key,
        renderTemplate(value, values),
      ]),
    );
  }
  return template;
}

function valueAtPath(input: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, part) => {
    if (!current || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[part];
  }, input);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isLikelyUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

export class ConnectorAgentExecutorAdapter implements AgentExecutorPort {
  constructor(
    private readonly connectorRepo: NoCodePipelineRepository,
  ) {}

  async executeAgent(
    input: string,
    context: string | null,
    connectorNameOrUrl: string,
  ): Promise<AgentResponse> {
    if (isLikelyUrl(connectorNameOrUrl)) {
      const response = await fetch(connectorNameOrUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: input, context: context ?? undefined }),
      });
      if (!response.ok) {
        throw new Error(`Agent HTTP error ${response.status}: ${await response.text()}`);
      }
      const body = (await response.json()) as Record<string, unknown>;
      return {
        output: String(body.output ?? body.message ?? body.content ?? ""),
      };
    }

    let connector = await this.connectorRepo.findConnectorById(
      connectorNameOrUrl as EvalConnectorId,
    );
    if (!connector) {
      connector = await this.connectorRepo.findConnectorByName(connectorNameOrUrl);
    }
    if (!connector) {
      throw new Error(`Connector not found: ${connectorNameOrUrl}`);
    }

    const payload = renderTemplate(connector.config.payloadTemplate, {
      input,
      context: context ? JSON.parse(context) : null,
    });

    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= connector.config.retries; attempt += 1) {
      try {
        const response = await fetch(connector.config.url, {
          method: connector.config.method,
          headers: {
            "Content-Type": "application/json",
            ...connector.config.headers,
          },
          body:
            connector.config.method === "GET"
              ? undefined
              : JSON.stringify(payload),
          signal: AbortSignal.timeout(connector.config.timeoutMs),
        });

        if (!response.ok) {
          throw new Error(`Connector HTTP ${response.status}: ${await response.text()}`);
        }

        const responseBody = (await response.json()) as unknown;
        const output = connector.config.responsePath
          ? valueAtPath(responseBody, connector.config.responsePath)
          : responseBody;

        return { output: String(output ?? "") };
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (attempt < connector.config.retries) {
          await delay(Math.pow(2, attempt) * 100);
        }
      }
    }

    throw lastError ?? new Error("Connector execution failed");
  }
}
