import { timed, newStepId } from "../core/trace-session";
import type { TraceSession } from "../core/trace-session";
import { getCurrentSession } from "../context/session-context";

function resolveSession(session?: TraceSession | null): TraceSession {
  if (session) return session;
  const current = getCurrentSession();
  if (!current) {
    throw new Error(
      "tracedTool requires a TraceSession (pass session or use runWithSession)",
    );
  }
  return current;
}

/**
 * Wraps a tool function with automatic tracing.
 *
 * @example
 * const searchDb = tracedTool(originalSearchDb, session, { name: 'search_db' });
 * const result = await searchDb(query); // tool step recorded automatically
 */
export function tracedTool<TInput extends unknown[], TOutput>(
  toolFn: (...args: TInput) => Promise<TOutput>,
  session?: TraceSession | null,
  options: {
    name: string;
    metadata?: Record<string, unknown>;
  } = { name: "tool" },
): (...args: TInput) => Promise<TOutput> {
  return async (...args: TInput): Promise<TOutput> => {
    const active = resolveSession(session);
    const stepId = newStepId();
    const { result, latencyMs, startedAt, endedAt } = await active
      .withActiveStep(stepId, () => timed(() => toolFn(...args)))
      .catch((err: unknown) => {
        const error = err instanceof Error ? err : new Error(String(err));
        active.addToolStep({
          id: stepId,
          name: options.name,
          input: args,
          output: null,
          error: error.message,
          latencyMs: 0,
          startedAt: new Date(),
          endedAt: new Date(),
          metadata: options.metadata,
        });
        throw err;
      });

    active.addToolStep({
      id: stepId,
      name: options.name,
      input: args,
      output: result,
      latencyMs,
      startedAt,
      endedAt,
      metadata: options.metadata,
    });

    return result;
  };
}
