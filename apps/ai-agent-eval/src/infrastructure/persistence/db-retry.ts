export class DatabaseConnectivityError extends Error {
  readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "DatabaseConnectivityError";
    this.cause = cause;
  }
}

const TRANSIENT_DB_CODES = new Set([
  // SQLSTATE connection exceptions
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "08007",
  "08P01",
  // admin shutdown / crash / cannot connect now
  "57P01",
  "57P02",
  "57P03",
  // too many connections
  "53300",
]);

const TRANSIENT_NODE_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
]);

function getErrorCode(err: unknown): string | null {
  if (err == null || typeof err !== "object") return null;
  const maybe = err as Record<string, unknown>;
  const code = maybe["code"];
  return typeof code === "string" ? code : null;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message ?? "";
  return String(err ?? "");
}

export function isTransientDbError(err: unknown): boolean {
  const code = getErrorCode(err);
  if (code && (TRANSIENT_DB_CODES.has(code) || TRANSIENT_NODE_CODES.has(code))) {
    return true;
  }

  const msg = getErrorMessage(err).toLowerCase();
  if (!msg) return false;

  return (
    msg.includes("connection") ||
    msg.includes("connect") ||
    msg.includes("socket") ||
    msg.includes("network") ||
    msg.includes("timeout") ||
    msg.includes("terminating connection") ||
    msg.includes("unable to connect")
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type RetryOptions = {
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
};

export async function withDbRetry<T>(
  operation: string,
  fn: () => Promise<T>,
  options?: RetryOptions,
): Promise<T> {
  const retries = options?.retries ?? 2;
  const baseDelayMs = options?.baseDelayMs ?? 120;
  const maxDelayMs = options?.maxDelayMs ?? 1000;

  let attempt = 0;
  let lastErr: unknown = undefined;

  while (attempt <= retries) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;

      if (!isTransientDbError(err) || attempt >= retries) {
        break;
      }

      const backoffMs = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      await sleep(backoffMs);
      attempt += 1;
    }
  }

  if (lastErr instanceof DatabaseConnectivityError) {
    throw lastErr;
  }

  if (isTransientDbError(lastErr)) {
    throw new DatabaseConnectivityError(
      `Database temporarily unavailable while ${operation}. Please retry.`,
      lastErr,
    );
  }

  throw lastErr;
}
