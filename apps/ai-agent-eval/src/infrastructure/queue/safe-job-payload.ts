import type { JobName, JobPayloadByName } from "./queue.types";
import { apiKeyIdForSecret } from "./api-key-reference";

const SENSITIVE_KEY_PATTERN =
  /^(apiKey|token|secret|authorization|bearer|authHeader|credentials|password)$/i;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeLegacyPayloadForRetry<N extends JobName>(
  payload: JobPayloadByName[N],
): JobPayloadByName[N] {
  if (!isRecord(payload)) return payload;
  if (typeof payload["apiKey"] !== "string" || typeof payload["apiKeyId"] === "string") {
    return payload;
  }

  const { apiKey, ...rest } = payload as unknown as JsonRecord & {
    apiKey: string;
  };
  return {
    ...rest,
    apiKeyId: apiKeyIdForSecret(apiKey),
  } as JobPayloadByName[N];
}

export function redactSensitivePayload(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => redactSensitivePayload(entry));
  if (!isRecord(value)) return value;

  const redacted: JsonRecord = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "apiKey" && typeof entry === "string") {
      redacted["apiKeyId"] = apiKeyIdForSecret(entry);
      continue;
    }
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      redacted[key] = "[redacted]";
      continue;
    }
    redacted[key] = redactSensitivePayload(entry);
  }
  return redacted;
}

export function safeJobPayloadSummary(value: unknown): unknown {
  return redactSensitivePayload(value);
}
