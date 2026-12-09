import { timed, newStepId } from "../core/trace-session";
import type { TraceSession } from "../core/trace-session";
import { getCurrentSession } from "../context/session-context";
import type { TokenUsage } from "../types";

function resolveSession(session?: TraceSession | null): TraceSession {
  if (session) return session;
  const current = getCurrentSession();
  if (!current) {
    throw new Error(
      "tracedLLM requires a TraceSession (pass session or use runWithSession)",
    );
  }
  return current;
}

/**
 * Wraps any LLM client callable with automatic tracing.
 *
 * @example
 * const llm = tracedLLM(originalLlm, session, {
 *   name: 'gpt-4o',
 *   extractTokenUsage: (res) => ({ promptTokens: res.usage.prompt_tokens, ... }),
 * });
 * const response = await llm(prompt); // traced automatically
 */
export function tracedLLM<TInput, TOutput>(
  llmFn: (input: TInput) => Promise<TOutput>,
  session?: TraceSession | null,
  options: {
    name?: string;
    extractTokenUsage?: (output: TOutput) => TokenUsage | null;
    extractOutput?: (output: TOutput) => unknown;
    metadata?: Record<string, unknown>;
  } = {},
): (input: TInput) => Promise<TOutput> {
  return async (input: TInput): Promise<TOutput> => {
    const active = resolveSession(session);
    const stepId = newStepId();
    const { result, latencyMs, startedAt, endedAt } = await active
      .withActiveStep(stepId, () => timed(() => llmFn(input)))
      .catch((err: unknown) => {
        const error = err instanceof Error ? err : new Error(String(err));
        active.addLlmStep({
          id: stepId,
          name: options.name ?? "llm_call",
          input,
          output: null,
          error: error.message,
          latencyMs: 0,
          startedAt: new Date(),
          endedAt: new Date(),
          metadata: options.metadata,
        });
        throw err;
      });

    active.addLlmStep({
      id: stepId,
      name: options.name ?? "llm_call",
      input,
      output: options.extractOutput ? options.extractOutput(result) : result,
      tokenUsage: options.extractTokenUsage?.(result) ?? null,
      latencyMs,
      startedAt,
      endedAt,
      metadata: options.metadata,
    });

    return result;
  };
}
