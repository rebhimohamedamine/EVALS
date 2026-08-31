import {
  getApiBaseUrl,
  withAuthHeaders,
  withForwardedSessionHeaders,
} from "@/lib/api/auth-headers";
import type { PromptStudioPromptSummary } from "@/types/project-activity";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function coerceString(value: unknown) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizePromptSummary(value: unknown): PromptStudioPromptSummary | null {
  if (!isRecord(value)) return null;

  const id = coerceString(value.id);
  const alias = coerceString(value.alias);
  const createdAt = coerceString(value.createdAt);
  const updatedAt = coerceString(value.updatedAt);
  if (!id || !alias || !createdAt || !updatedAt) return null;

  const latestRaw = value.latestVersion;
  const latestVersion =
    isRecord(latestRaw) &&
    typeof latestRaw.version === "number" &&
    coerceString(latestRaw.committedAt)
      ? {
          version: latestRaw.version,
          label: coerceString(latestRaw.label) ?? undefined,
          committedAt: latestRaw.committedAt as string,
        }
      : undefined;

  return {
    id,
    alias,
    description: coerceString(value.description) ?? "",
    createdAt,
    updatedAt,
    latestVersion,
  };
}

export async function fetchPromptStudioPrompts(
  extraHeaders?: HeadersInit,
): Promise<PromptStudioPromptSummary[]> {
  const response = await fetch(
    new URL("/prompt-studio/prompts", `${getApiBaseUrl()}/`),
    {
      cache: "no-store",
      credentials: "include",
      headers: extraHeaders
        ? withForwardedSessionHeaders(extraHeaders)
        : withAuthHeaders(),
    },
  );

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Prompt Studio request failed (${response.status}): ${message}`,
    );
  }

  const payload = (await response.json()) as { prompts?: unknown[] };
  const prompts = Array.isArray(payload.prompts) ? payload.prompts : [];

  return prompts
    .map((prompt) => normalizePromptSummary(prompt))
    .filter((prompt): prompt is PromptStudioPromptSummary => prompt !== null);
}
