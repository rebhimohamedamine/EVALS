import { AsyncLocalStorage } from "node:async_hooks";
import type { TraceSession } from "../core/trace-session";

const sessionStorage = new AsyncLocalStorage<TraceSession>();

/** Run `fn` with `session` as the current TraceSession (for adapters). */
export function runWithSession<T>(
  session: TraceSession,
  fn: () => T,
): T {
  return sessionStorage.run(session, fn);
}

export function getCurrentSession(): TraceSession | undefined {
  return sessionStorage.getStore();
}

export function requireCurrentSession(): TraceSession {
  const session = getCurrentSession();
  if (!session) {
    throw new Error(
      "No active TraceSession. Call runWithSession(session, ...) or pass session explicitly.",
    );
  }
  return session;
}
