import { timed, newStepId } from "../core/trace-session";
import type { TraceSession } from "../core/trace-session";
import { getCurrentSession } from "../context/session-context";

function resolveSession(session?: TraceSession | null): TraceSession {
  if (session) return session;
  const current = getCurrentSession();
  if (!current) {
    throw new Error(
      "tracedRetriever requires a TraceSession (pass session or use runWithSession)",
    );
  }
  return current;
}

/**
 * Wraps a retriever function with automatic tracing.
 *
 * @example
 * const retrieve = tracedRetriever(vectorSearch, session, { name: 'vector_db' });
 * const docs = await retrieve(query); // retrieval step recorded automatically
 */
export function tracedRetriever<TInput extends unknown[], TOutput>(
  retrieverFn: (...args: TInput) => Promise<TOutput>,
  session?: TraceSession | null,
  options: {
    name: string;
    metadata?: Record<string, unknown>;
  } = { name: "retrieval" },
): (...args: TInput) => Promise<TOutput> {
  return async (...args: TInput): Promise<TOutput> => {
    const active = resolveSession(session);
    const stepId = newStepId();
    const { result, latencyMs, startedAt, endedAt } = await active
      .withActiveStep(stepId, () => timed(() => retrieverFn(...args)))
      .catch((err: unknown) => {
        const error = err instanceof Error ? err : new Error(String(err));
        active.addRetrievalStep({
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

    active.addRetrievalStep({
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
