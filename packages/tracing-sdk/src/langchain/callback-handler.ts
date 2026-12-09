import type { TraceSession } from "../core/trace-session";
import type { AdapterOptions } from "../adapters/shared";
import {
  resolveAdapterSession,
  safeJson,
  tokenUsageFromOpenAI,
} from "../adapters/shared";

type RunState = {
  kind: "llm" | "tool" | "chain";
  name: string;
  input: unknown;
  startedAt: Date;
  start: number;
  parentRunId: string | null;
};

/**
 * LangChain / LangGraph callback handler that writes llm_call + tool_call
 * steps onto the active TraceSession.
 *
 * Pass the same handler instance to LangGraph — it uses LangChain callbacks.
 *
 * @example
 * ```ts
 * import { EvalsCallbackHandler } from "@evals/tracing-sdk/langchain";
 * const handler = new EvalsCallbackHandler({ session });
 * await chain.invoke(input, { callbacks: [handler] });
 * ```
 */
export class EvalsCallbackHandler {
  readonly name = "evals_callback_handler";
  private readonly runs = new Map<string, RunState>();
  private readonly options: AdapterOptions;

  constructor(options: AdapterOptions = {}) {
    this.options = options;
  }

  private session(): TraceSession {
    return resolveAdapterSession(this.options.session);
  }

  async handleChatModelStart(
    _llm: unknown,
    messages: unknown,
    runId: string,
    parentRunId?: string,
    _extraParams?: unknown,
    _tags?: string[],
    metadata?: Record<string, unknown>,
    name?: string,
  ): Promise<void> {
    this.runs.set(runId, {
      kind: "llm",
      name:
        (typeof name === "string" && name) ||
        stringFrom(metadata?.ls_model_name) ||
        "chat_model",
      input: safeJson(messages),
      startedAt: new Date(),
      start: Date.now(),
      parentRunId: parentRunId ?? null,
    });
  }

  async handleLLMStart(
    _llm: unknown,
    prompts: string[],
    runId: string,
    parentRunId?: string,
    _extraParams?: unknown,
    _tags?: string[],
    metadata?: Record<string, unknown>,
    name?: string,
  ): Promise<void> {
    this.runs.set(runId, {
      kind: "llm",
      name:
        (typeof name === "string" && name) ||
        stringFrom(metadata?.ls_model_name) ||
        "llm",
      input: safeJson(prompts),
      startedAt: new Date(),
      start: Date.now(),
      parentRunId: parentRunId ?? null,
    });
  }

  async handleLLMEnd(output: unknown, runId: string): Promise<void> {
    const state = this.runs.get(runId);
    this.runs.delete(runId);
    if (!state || state.kind !== "llm") return;

    const llmOutput =
      output && typeof output === "object"
        ? (output as { llmOutput?: { tokenUsage?: unknown; usage?: unknown } })
            .llmOutput
        : undefined;
    const generations =
      output && typeof output === "object"
        ? (output as { generations?: unknown }).generations
        : undefined;

    this.session().addLlmStep({
      id: runId,
      parentId: state.parentRunId,
      name: state.name,
      input: state.input,
      output: safeJson(generations ?? output),
      tokenUsage:
        tokenUsageFromOpenAI(llmOutput?.tokenUsage) ??
        tokenUsageFromOpenAI(llmOutput?.usage) ??
        tokenUsageFromLangChain(output),
      latencyMs: Date.now() - state.start,
      startedAt: state.startedAt,
      endedAt: new Date(),
      metadata: { ...this.options.metadata, provider: "langchain" },
    });
  }

  async handleLLMError(error: unknown, runId: string): Promise<void> {
    const state = this.runs.get(runId);
    this.runs.delete(runId);
    if (!state || state.kind !== "llm") return;
    const message =
      error instanceof Error ? error.message : String(error ?? "llm error");
    this.session().addLlmStep({
      id: runId,
      parentId: state.parentRunId,
      name: state.name,
      input: state.input,
      output: null,
      error: message,
      latencyMs: Date.now() - state.start,
      startedAt: state.startedAt,
      endedAt: new Date(),
      metadata: { ...this.options.metadata, provider: "langchain" },
    });
  }

  async handleToolStart(
    tool: unknown,
    input: string,
    runId: string,
    parentRunId?: string,
    _tags?: string[],
    metadata?: Record<string, unknown>,
    name?: string,
  ): Promise<void> {
    const toolName =
      (typeof name === "string" && name) ||
      stringFrom((tool as { name?: unknown })?.name) ||
      stringFrom(metadata?.name) ||
      "tool";
    this.runs.set(runId, {
      kind: "tool",
      name: toolName,
      input: safeJson(tryParse(input)),
      startedAt: new Date(),
      start: Date.now(),
      parentRunId: parentRunId ?? null,
    });
  }

  async handleToolEnd(output: unknown, runId: string): Promise<void> {
    const state = this.runs.get(runId);
    this.runs.delete(runId);
    if (!state || state.kind !== "tool") return;
    this.session().addToolStep({
      id: runId,
      parentId: state.parentRunId,
      name: state.name,
      input: state.input,
      output: safeJson(output),
      latencyMs: Date.now() - state.start,
      startedAt: state.startedAt,
      endedAt: new Date(),
      metadata: { ...this.options.metadata, provider: "langchain" },
    });
  }

  async handleToolError(error: unknown, runId: string): Promise<void> {
    const state = this.runs.get(runId);
    this.runs.delete(runId);
    if (!state || state.kind !== "tool") return;
    const message =
      error instanceof Error ? error.message : String(error ?? "tool error");
    this.session().addToolStep({
      id: runId,
      parentId: state.parentRunId,
      name: state.name,
      input: state.input,
      output: null,
      error: message,
      latencyMs: Date.now() - state.start,
      startedAt: state.startedAt,
      endedAt: new Date(),
      metadata: { ...this.options.metadata, provider: "langchain" },
    });
  }
}

/** Alias — LangGraph uses the same callback protocol. */
export const EvalsLangGraphCallbackHandler = EvalsCallbackHandler;

function stringFrom(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function tryParse(input: string): unknown {
  try {
    return JSON.parse(input) as unknown;
  } catch {
    return input;
  }
}

function tokenUsageFromLangChain(output: unknown) {
  if (!output || typeof output === "object") {
    const usage =
      output && typeof output === "object"
        ? (output as { llmOutput?: { tokenUsage?: Record<string, unknown> } })
            .llmOutput?.tokenUsage
        : undefined;
    if (!usage) return null;
    const prompt =
      typeof usage.promptTokens === "number"
        ? usage.promptTokens
        : typeof usage.input_tokens === "number"
          ? usage.input_tokens
          : 0;
    const completion =
      typeof usage.completionTokens === "number"
        ? usage.completionTokens
        : typeof usage.output_tokens === "number"
          ? usage.output_tokens
          : 0;
    const total =
      typeof usage.totalTokens === "number"
        ? usage.totalTokens
        : prompt + completion;
    if (!prompt && !completion && !total) return null;
    return {
      promptTokens: prompt,
      completionTokens: completion,
      totalTokens: total,
    };
  }
  return null;
}
