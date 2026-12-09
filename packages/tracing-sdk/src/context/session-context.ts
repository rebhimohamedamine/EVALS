import { AsyncLocalStorage } from "node:async_hooks";
import type { TraceSession } from "../core/trace-session";

const sessionStorage = new AsyncLocalStorage<TraceSession>();
const stepStorage = new AsyncLocalStorage<string>();

/** Run `fn` with `session` as the current TraceSession (for adapters). */
export function runWithSession<T>(session: TraceSession, fn: () => T): T {
  return sessionStorage.run(session, fn);
}

export function getCurrentSession(): TraceSession | undefined {
  return sessionStorage.getStore();
}

/**
 * Run `fn` with `stepId` as the current active step, so that any step
 * recorded anywhere during `fn`'s (possibly async) execution — directly or
 * through a nested wrapper — defaults to `stepId` as its parent.
 */
export function runWithStep<T>(stepId: string, fn: () => T): T {
  return stepStorage.run(stepId, fn);
}

/** The step id of the innermost currently-active step, or null at the root. */
export function getCurrentStepId(): string | null {
  return stepStorage.getStore() ?? null;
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
