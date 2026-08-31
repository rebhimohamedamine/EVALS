import type { TraceSession } from "../core/trace-session";
import type { AdapterOptions } from "../adapters/shared";
import {
  extractChatChoiceText,
  resolveAdapterSession,
  safeJson,
  tokenUsageFromOpenAI,
} from "../adapters/shared";

type AnyFn = (...args: unknown[]) => unknown;

export type WrapOpenAIOptions = AdapterOptions & {
  /** Step name prefix. Default: model id or "openai". */
  name?: string;
};

/**
 * Explicit wrap of an OpenAI SDK client. Intercepts:
 * - `chat.completions.create`
 * - `responses.create` (when present)
 *
 * Streaming calls are recorded when the stream finishes (or errors).
 *
 * @example
 * ```ts
 * import OpenAI from "openai";
 * import { wrapOpenAI } from "@evals/tracing-sdk/openai";
 * import { runWithSession } from "@evals/tracing-sdk";
 *
 * const openai = wrapOpenAI(new OpenAI());
 * await runWithSession(session, async () => {
 *   await openai.chat.completions.create({ model: "gpt-4o-mini", messages: [...] });
 * });
 * ```
 */
export function wrapOpenAI<T extends object>(
  client: T,
  options: WrapOpenAIOptions = {},
): T {
  return wrapDeep(client, options, []) as T;
}

function wrapDeep(
  target: object,
  options: WrapOpenAIOptions,
  path: string[],
): object {
  return new Proxy(target, {
    get(obj, prop, receiver) {
      const value = Reflect.get(obj, prop, receiver);
      if (typeof prop !== "string") return value;

      if (typeof value === "function") {
        if (isCreatePath(path, prop)) {
          return wrapCreate(value.bind(obj), options, [...path, prop]);
        }
        return value.bind(obj);
      }

      if (value && typeof value === "object") {
        return wrapDeep(value as object, options, [...path, prop]);
      }
      return value;
    },
  });
}

function isCreatePath(path: string[], prop: string): boolean {
  if (prop !== "create") return false;
  const joined = [...path, prop].join(".");
  return (
    joined.endsWith("chat.completions.create") ||
    joined.endsWith("completions.create") ||
    joined.endsWith("responses.create")
  );
}

function wrapCreate(
  original: AnyFn,
  options: WrapOpenAIOptions,
  path: string[],
) {
  return async function tracedCreate(...args: unknown[]) {
    const session = resolveAdapterSession(options.session);
    const params = (args[0] ?? {}) as Record<string, unknown>;
    const model =
      typeof params.model === "string"
        ? params.model
        : (options.name ?? "openai");
    const stream = params.stream === true;
    const startedAt = new Date();
    const start = Date.now();
    const stepName = options.name ?? model;
    const meta = {
      ...options.metadata,
      provider: "openai",
      api: path.join("."),
      model,
      stream,
    };

    try {
      const result = await (original as (...a: unknown[]) => Promise<unknown>)(
        ...args,
      );
      if (stream && result && typeof result === "object") {
        return wrapStream(result, {
          session,
          stepName,
          input: safeJson(params),
          startedAt,
          start,
          metadata: meta,
        });
      }

      const endedAt = new Date();
      session.addLlmStep({
        name: stepName,
        input: safeJson(params),
        output: extractChatChoiceText(result) ?? safeJson(result),
        tokenUsage: tokenUsageFromOpenAI(
          result && typeof result === "object"
            ? (result as { usage?: unknown }).usage
            : null,
        ),
        latencyMs: Date.now() - start,
        startedAt,
        endedAt,
        metadata: meta,
      });
      return result;
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      session.addLlmStep({
        name: stepName,
        input: safeJson(params),
        output: null,
        error: error.message,
        latencyMs: Date.now() - start,
        startedAt,
        endedAt: new Date(),
        metadata: meta,
      });
      throw err;
    }
  };
}

function wrapStream(
  stream: object,
  ctx: {
    session: TraceSession;
    stepName: string;
    input: unknown;
    startedAt: Date;
    start: number;
    metadata: Record<string, unknown>;
  },
) {
  const chunks: unknown[] = [];
  let usage: unknown = null;
  let recorded = false;

  const record = (error?: string) => {
    if (recorded) return;
    recorded = true;
    ctx.session.addLlmStep({
      name: ctx.stepName,
      input: ctx.input,
      output: error ? null : safeJson(chunks.length ? chunks : stream),
      error: error ?? null,
      tokenUsage: tokenUsageFromOpenAI(usage),
      latencyMs: Date.now() - ctx.start,
      startedAt: ctx.startedAt,
      endedAt: new Date(),
      metadata: ctx.metadata,
    });
  };

  return new Proxy(stream, {
    get(obj, prop, receiver) {
      const value = Reflect.get(obj, prop, receiver);
      if (prop === Symbol.asyncIterator && typeof value === "function") {
        return async function* tracedIterator(this: unknown) {
          try {
            const iter = (value as () => AsyncIterator<unknown>).call(obj);
            for await (const chunk of {
              [Symbol.asyncIterator]: () => iter,
            }) {
              chunks.push(summarizeChunk(chunk));
              const chunkUsage =
                chunk && typeof chunk === "object"
                  ? (chunk as { usage?: unknown }).usage
                  : null;
              if (chunkUsage) usage = chunkUsage;
              yield chunk;
            }
            record();
          } catch (err) {
            const error = err instanceof Error ? err : new Error(String(err));
            record(error.message);
            throw err;
          }
        };
      }
      if (typeof value === "function") {
        return value.bind(obj);
      }
      return value;
    },
  });
}

function summarizeChunk(chunk: unknown): unknown {
  if (!chunk || typeof chunk !== "object") return chunk;
  const c = chunk as {
    choices?: Array<{ delta?: { content?: string }; text?: string }>;
    type?: string;
  };
  if (Array.isArray(c.choices) && c.choices[0]) {
    return {
      content: c.choices[0].delta?.content ?? c.choices[0].text ?? null,
    };
  }
  return { type: c.type ?? "chunk" };
}
