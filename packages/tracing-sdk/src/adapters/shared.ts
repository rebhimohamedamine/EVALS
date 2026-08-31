import type { TraceSession } from "../core/trace-session";
import { getCurrentSession } from "../context/session-context";
import type { TokenUsage } from "../types";

export type AdapterOptions = {
  session?: TraceSession | null;
  metadata?: Record<string, unknown>;
};

export function resolveAdapterSession(
  session?: TraceSession | null,
): TraceSession {
  if (session) return session;
  const current = getCurrentSession();
  if (!current) {
    throw new Error(
      "No active TraceSession. Pass { session } or wrap the call in runWithSession(...).",
    );
  }
  return current;
}

const SECRET_RE = /api[_-]?key|authorization|token|password|secret/i;

export function safeJson(value: unknown, depth = 0, maxText = 12_000): unknown {
  if (depth > 8) return "<truncated: max depth>";
  if (
    value == null ||
    typeof value === "boolean" ||
    typeof value === "number"
  ) {
    return value;
  }
  if (typeof value === "string") {
    return value.length > maxText
      ? `${value.slice(0, maxText)}... <truncated ${value.length - maxText} chars>`
      : value;
  }
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value
      .slice(0, 200)
      .map((item) => safeJson(item, depth + 1, maxText));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(
      value as Record<string, unknown>,
    )) {
      out[key] = SECRET_RE.test(key)
        ? "<redacted>"
        : safeJson(item, depth + 1, maxText);
    }
    return out;
  }
  try {
    return String(value);
  } catch {
    return `<unserializable ${typeof value}>`;
  }
}

export function tokenUsageFromOpenAI(usage: unknown): TokenUsage | null {
  if (!usage || typeof usage !== "object") return null;
  const u = usage as Record<string, unknown>;
  const prompt =
    numberOrNull(u.prompt_tokens) ??
    numberOrNull(u.input_tokens) ??
    numberOrNull(u.promptTokens);
  const completion =
    numberOrNull(u.completion_tokens) ??
    numberOrNull(u.output_tokens) ??
    numberOrNull(u.completionTokens);
  if (prompt == null && completion == null) return null;
  const promptTokens = prompt ?? 0;
  const completionTokens = completion ?? 0;
  const total =
    numberOrNull(u.total_tokens) ??
    numberOrNull(u.totalTokens) ??
    promptTokens + completionTokens;
  return { promptTokens, completionTokens, totalTokens: total };
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function extractChatChoiceText(response: unknown): unknown {
  if (!response || typeof response !== "object") return response;
  const choices = (response as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0)
    return safeJson(response);
  const first = choices[0] as {
    message?: { content?: unknown };
    text?: unknown;
  };
  if (first?.message?.content != null) return safeJson(first.message.content);
  if (first?.text != null) return safeJson(first.text);
  return safeJson(response);
}
