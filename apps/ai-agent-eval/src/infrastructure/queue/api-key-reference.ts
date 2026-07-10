import { createHash, timingSafeEqual } from "node:crypto";
import {
  InvalidApiKeyError,
  isValidApiKey,
  listConfiguredApiKeys,
} from "../persistence/project-scope";

const API_KEY_ID_PREFIX = "sha256:";

export function apiKeyIdForSecret(apiKey: string): string {
  return `${API_KEY_ID_PREFIX}${createHash("sha256").update(apiKey).digest("hex")}`;
}

function secureEquals(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

export function resolveApiKeyId(apiKeyId: string): string {
  for (const candidate of listConfiguredApiKeys()) {
    if (!isValidApiKey(candidate)) continue;
    if (secureEquals(apiKeyIdForSecret(candidate), apiKeyId)) {
      return candidate;
    }
  }
  throw new InvalidApiKeyError();
}

