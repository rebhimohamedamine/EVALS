import { BaseExtractor } from "./extractor-base";
import type { EvaluationArtifactToolCall } from "../eval-architecture";

type JsonLikeOutput = {
  toolCalls?: unknown;
  connectorResponse?: {
    results?: Array<{
      trace?: {
        steps?: unknown;
      };
    }>;
  };
};

function parseJsonLike(output: string): JsonLikeOutput | null {
  const trimmed = output.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return null;
  }

  try {
    return JSON.parse(trimmed) as JsonLikeOutput;
  } catch {
    return null;
  }
}

function normalizeToolCalls(input: unknown): EvaluationArtifactToolCall[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const record = value as Record<string, unknown>;
    const name =
      typeof record.name === "string"
        ? record.name
        : typeof record.tool === "string"
          ? record.tool
          : "";
    if (!name) return [];
    return [
      {
        name,
        ...(record.arguments !== undefined
          ? { arguments: record.arguments }
          : {}),
        ...(typeof record.stepId === "string" ? { stepId: record.stepId } : {}),
      },
    ];
  });
}

function normalizeTraceSteps(input: unknown): EvaluationArtifactToolCall[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const record = value as Record<string, unknown>;
    if (record["type"] !== "tool_call") return [];
    const name = typeof record["name"] === "string" ? record["name"] : "";
    if (!name) return [];
    return [
      {
        name,
        ...(record["input"] !== undefined ? { arguments: record["input"] } : {}),
        ...(record["sequence"] !== undefined
          ? { stepId: String(record["sequence"]) }
          : {}),
      },
    ];
  });
}

export class ToolCallsExtractor extends BaseExtractor {
  readonly id = "toolCalls";

  extract(output: string) {
    const parsed = parseJsonLike(output);
    const toolCalls = [
      ...normalizeToolCalls(parsed?.toolCalls),
      ...normalizeTraceSteps(
        parsed?.connectorResponse?.results?.flatMap(
          (result) => result.trace?.steps ?? [],
        ),
      ),
    ];
    return toolCalls.length > 0 ? { toolCalls } : {};
  }
}
