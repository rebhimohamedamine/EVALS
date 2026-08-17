import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export class UnsafeWebhookUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeWebhookUrlError";
  }
}

const BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.",
  "metadata.google.internal",
  "metadata.google.internal.",
]);

export function isBlockedIp(ip: string): boolean {
  if (ip.startsWith("::ffff:")) {
    return isBlockedIp(ip.slice("::ffff:".length));
  }

  if (ip.includes(":")) {
    const normalized = ip.toLowerCase();
    if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") return true;
    if (normalized.startsWith("fe80:")) return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
    return false;
  }

  const parts = ip.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

export async function assertSafeWebhookUrl(
  raw: string,
  resolveHost?: (hostname: string) => Promise<string[]>,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new UnsafeWebhookUrlError("Webhook URL is not a valid URL.");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new UnsafeWebhookUrlError("Webhook URL must use http or https.");
  }

  const hostname = parsed.hostname.replace(/\.$/, "").toLowerCase();
  if (!hostname) {
    throw new UnsafeWebhookUrlError("Webhook URL is missing a hostname.");
  }
  if (BLOCKED_HOSTS.has(hostname) || hostname.endsWith(".localhost")) {
    throw new UnsafeWebhookUrlError("Webhook URL host is not allowed.");
  }

  if (isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new UnsafeWebhookUrlError("Webhook URL must not target a private address.");
    }
    return parsed;
  }

  if (!resolveHost && (process.env["NODE_ENV"] === "test" || process.env["VITEST"] === "true")) {
    return parsed;
  }

  const addresses = await (resolveHost ?? lookupAddresses)(hostname);
  if (addresses.length === 0 || addresses.some((address) => isBlockedIp(address))) {
    throw new UnsafeWebhookUrlError("Webhook URL must not target a private address.");
  }
  return parsed;
}

async function lookupAddresses(hostname: string): Promise<string[]> {
  const results = await dnsLookup(hostname, { all: true });
  return results.map((result) => result.address);
}
