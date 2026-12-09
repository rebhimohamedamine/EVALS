import { getApiBaseUrl, withAuthHeaders } from "@/lib/api/auth-headers";
import type { EviChatRequest, EviChatResponse } from "@/types/evi";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function coerceString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export async function askEvi(request: EviChatRequest): Promise<EviChatResponse> {
  const response = await fetch(`${getApiBaseUrl()}/evi/chat`, {
    method: "POST",
    cache: "no-store",
    credentials: "include",
    headers: withAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(request),
  });

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = isRecord(payload) ? coerceString(payload.error) : null;
    throw new Error(message ?? `Evi request failed (${response.status})`);
  }

  if (!isRecord(payload) || !coerceString(payload.conversation_id)) {
    throw new Error("Invalid Evi response");
  }

  return payload as EviChatResponse;
}

type EviChatStreamEvent =
  | { type: "delta"; text: string }
  | { type: "result"; response: EviChatResponse }
  | { type: "error"; error: string };

/**
 * Streaming counterpart to askEvi: reads the `/evi/chat?stream=1` NDJSON
 * response, forwarding each answer chunk to `onDelta` as it arrives, and
 * resolves with the same full response `askEvi` would have returned.
 */
export async function askEviStream(
  request: EviChatRequest,
  onDelta: (text: string) => void,
  options?: { signal?: AbortSignal },
): Promise<EviChatResponse> {
  const response = await fetch(`${getApiBaseUrl()}/evi/chat?stream=1`, {
    method: "POST",
    cache: "no-store",
    credentials: "include",
    headers: withAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(request),
    signal: options?.signal,
  });

  if (!response.ok || !response.body) {
    const payload: unknown = await response.json().catch(() => null);
    const message = isRecord(payload) ? coerceString(payload.error) : null;
    throw new Error(message ?? `Evi request failed (${response.status})`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: EviChatResponse | null = null;

  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const event = JSON.parse(trimmed) as EviChatStreamEvent;
    if (event.type === "delta") {
      onDelta(event.text);
    } else if (event.type === "result") {
      result = event.response;
    } else if (event.type === "error") {
      throw new Error(event.error);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) handleLine(line);
  }
  const trailing = buffer.trim();
  if (trailing) handleLine(trailing);

  if (!result) {
    throw new Error("Evi response stream ended without a result.");
  }
  return result;
}
