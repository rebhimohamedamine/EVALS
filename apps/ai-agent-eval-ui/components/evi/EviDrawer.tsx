"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronRight,
  Clock,
  Loader2,
  Plus,
  Sparkles,
} from "lucide-react";

import { askEviStream } from "@/lib/api/evi";
import { cn } from "@/lib/utils";
import type { EviAgentStep, EviCurrentUIContext } from "@/types/evi";
import { EviChart } from "@/components/evi/EviChart";
import { EviMarkdown } from "@/components/evi/EviMarkdown";
import { useEvi, type EviUiMessage } from "@/components/evi/EviProvider";

function EviMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={className}
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
    >
      <path d="M4.5 5.5c0-1.4 1.1-2.5 2.5-2.5h.5c1.7 0 3 1.3 3 3v.2c0 1.1-.6 2-1.5 2.5L6.5 10.5" />
      <path d="M11.5 10.5c0 1.4-1.1 2.5-2.5 2.5H8.5c-1.7 0-3-1.3-3-3v-.2c0-1.1.6-2 1.5-2.5L9.5 5.5" />
    </svg>
  );
}

const COMMANDS = [
  { cmd: "/analyze", hint: "analyze traces on this screen" },
  { cmd: "/clear", hint: "new session" },
  { cmd: "/help", hint: "list commands" },
] as const;

function contextChipLabel(context: EviCurrentUIContext | null) {
  if (!context) return "No screen context";
  if (context.focus?.type === "trace") return `Trace ${context.focus.id.slice(0, 8)}`;
  if (context.focus?.type === "span") return `Span ${context.focus.id.slice(0, 8)}`;
  if (context.focus?.type === "session") return `Session ${context.focus.id.slice(0, 8)}`;
  return context.route;
}

function AgentSteps({ steps }: { steps: EviAgentStep[] }) {
  return (
    <div className="mb-2 space-y-1.5 font-mono text-[11px] leading-5 text-neutral-600">
      {steps.map((step, index) => {
        if (step.type === "thought") {
          return (
            <div key={`t-${index}`} className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
              <span>Thought for a few seconds</span>
            </div>
          );
        }
        if (step.type === "tool_call") {
          return (
            <div key={`c-${index}`} className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
              <span className="text-neutral-800">{step.name}</span>
            </div>
          );
        }
        if (step.type === "tool_result") {
          return (
            <div
              key={`r-${index}`}
              className={cn(
                "pl-3.5 text-[10px]",
                step.ok ? "text-neutral-500" : "text-red-600",
              )}
            >
              {step.summary}
            </div>
          );
        }
        return (
          <div key={`ch-${index}`} className="pl-1">
            <EviChart {...step.chart} />
          </div>
        );
      })}
    </div>
  );
}

function MessageBlock({ message }: { message: EviUiMessage }) {
  if (message.role === "user") {
    return (
      <div className="font-mono text-[12px] leading-5 text-neutral-800">
        <span className="text-rose-600">&gt; </span>
        {message.content}
      </div>
    );
  }

  return (
    <div className="space-y-2 text-[13.5px] leading-6 text-neutral-800">
      {message.steps && message.steps.length > 0 ? (
        <AgentSteps steps={message.steps} />
      ) : null}
      {message.streaming && message.content.length === 0 ? (
        <div className="flex items-center gap-1.5 py-0.5">
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-neutral-400 [animation-delay:-0.2s]" />
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-neutral-400 [animation-delay:-0.1s]" />
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-neutral-400" />
        </div>
      ) : (
        <EviMarkdown text={message.content} />
      )}
      {message.diagnosis?.failure_mode && message.diagnosis.failure_mode !== "none" ? (
        <p className="font-mono text-[11px] text-neutral-500">
          mode: {message.diagnosis.failure_mode} · {message.diagnosis.confidence}
        </p>
      ) : null}
      {message.nav_links && message.nav_links.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {message.nav_links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="rounded border border-neutral-200 bg-white px-2 py-0.5 text-[11px] text-sky-700 hover:bg-sky-50"
            >
              {link.label}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function EviDrawer() {
  const {
    state,
    openEvi,
    closeEvi,
    setLoading,
    setError,
    appendMessages,
    setConversationId,
    clearDraftSeed,
    resetConversation,
    beginAssistantStream,
    appendStreamDelta,
    finalizeMessage,
    removeMessageIfEmpty,
  } = useEvi();
  const [input, setInput] = useState("");
  const [showHistoryHint, setShowHistoryHint] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const commandMatches = useMemo(() => {
    if (!input.startsWith("/")) return [];
    const q = input.toLowerCase();
    return COMMANDS.filter((item) => item.cmd.startsWith(q) || q === "/");
  }, [input]);

  useEffect(() => {
    if (state.draftSeed) {
      setInput(state.draftSeed);
      clearDraftSeed();
      openEvi();
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [clearDraftSeed, openEvi, state.draftSeed]);

  useEffect(() => {
    if (!state.open) return;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [state.messages, state.loading, state.open]);

  // Evi is a persistent, viewport-docked rail/drawer that floats above
  // everything else (z-[130]). Any other fixed-positioned panel that docks
  // to the right edge needs to know how much width Evi is currently
  // claiming so it doesn't render underneath it. Published as a CSS
  // variable so unrelated components can read it without prop-drilling.
  useEffect(() => {
    document.documentElement.style.setProperty(
      "--evi-dock-width",
      state.open ? "min(100vw, 380px)" : "36px",
    );
    return () => {
      document.documentElement.style.setProperty("--evi-dock-width", "0px");
    };
  }, [state.open]);

  async function sendMessage(raw?: string) {
    const text = (raw ?? input).trim();
    const uiContext = state.uiContext;
    if (!text || !uiContext || state.loading) return;

    if (text === "/clear" || text === "/new") {
      resetConversation();
      setInput("");
      appendMessages([
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: "New session started.",
          created_at: new Date().toISOString(),
        },
      ]);
      return;
    }

    const userMessage: EviUiMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
      created_at: new Date().toISOString(),
    };
    appendMessages([userMessage]);
    setInput("");
    setLoading(true);
    setError(null);

    const assistantId = `a-${Date.now()}`;
    beginAssistantStream(assistantId);

    try {
      const response = await askEviStream(
        {
          projectId: uiContext.project_id,
          message: text,
          conversationId: state.conversationId ?? undefined,
          uiContext: {
            ...uiContext,
            captured_at: new Date().toISOString(),
          },
        },
        (delta) => appendStreamDelta(assistantId, delta),
      );
      setConversationId(response.conversation_id);
      finalizeMessage(assistantId, {
        content: response.message.content,
        diagnosis: response.message.diagnosis,
        steps: response.message.steps,
        created_at: response.message.created_at,
        nav_links: response.nav_links,
        mode: response.mode,
        model: response.model,
      });
    } catch (error) {
      removeMessageIfEmpty(assistantId);
      setError(error instanceof Error ? error.message : "Evi request failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {/* Always-on vertical rail (Ollie-style) */}
      <div
        className="fixed inset-y-0 right-0 z-[130] flex"
        data-test="evi-rail-host"
      >
        {!state.open ? (
          <button
            type="button"
            data-test="evi-rail"
            onClick={() => openEvi()}
            className="flex h-full w-9 flex-col items-center border-l border-neutral-200 bg-[#f3f4f6] pt-3 text-neutral-600 hover:bg-neutral-200/80"
            aria-label="Open Evi"
          >
            <EviMark className="mb-2 h-3.5 w-3.5 text-rose-600" />
            <span
              className="mt-1 text-[11px] font-medium tracking-[0.18em] text-neutral-700"
              style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}
            >
              Evi
            </span>
            <span className="mt-auto mb-6 flex h-7 w-7 items-center justify-center rounded-md bg-neutral-900 text-[#f5d547]">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
          </button>
        ) : null}

        <aside
          data-test="evi-drawer"
          className={cn(
            "flex h-full flex-col border-l border-neutral-200 bg-[#eef1f4] text-neutral-900 shadow-xl transition-[width] duration-200 ease-out",
            state.open ? "w-[min(100vw,380px)]" : "w-0 overflow-hidden border-0",
          )}
          aria-hidden={!state.open}
        >
          <header className="flex h-11 shrink-0 items-center gap-2 border-b border-neutral-200/80 px-3">
            <button
              type="button"
              onClick={closeEvi}
              className="rounded p-1 text-neutral-500 hover:bg-neutral-200/70"
              aria-label="Collapse Evi"
              data-test="evi-collapse"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <EviMark className="h-3.5 w-3.5 text-rose-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="text-sm font-semibold">Evi</span>
                <span className="truncate font-mono text-[11px] text-neutral-500">
                  {state.conversationId ? "session" : "New chat"}
                </span>
              </div>
              <p className="truncate font-mono text-[10px] text-neutral-500">
                {contextChipLabel(state.uiContext)}
              </p>
            </div>
            <button
              type="button"
              className="rounded p-1 text-neutral-500 hover:bg-neutral-200/70"
              aria-label="Session info"
              onClick={() => setShowHistoryHint((v) => !v)}
            >
              <Clock className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="rounded p-1 text-neutral-500 hover:bg-neutral-200/70"
              aria-label="New chat"
              onClick={() => {
                resetConversation();
                setInput("");
              }}
            >
              <Plus className="h-4 w-4" />
            </button>
          </header>

          {showHistoryHint ? (
            <div className="border-b border-neutral-200 bg-white/60 px-3 py-2 font-mono text-[11px] text-neutral-600">
              Sessions stay in this browser tab for now. Use /clear for a fresh thread.
            </div>
          ) : null}

          <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
            {state.messages.length === 0 ? (
              <div className="space-y-3 font-mono text-[12px] leading-5 text-neutral-600">
                <p>Investigate traces, analyze performance, or run actions.</p>
                <ul className="space-y-1.5">
                  <li>
                    Run{" "}
                    <button
                      type="button"
                      className="text-rose-600 hover:underline"
                      onClick={() => void sendMessage("/analyze")}
                    >
                      /analyze
                    </button>{" "}
                    to analyze traces.
                  </li>
                  <li>
                    Run{" "}
                    <button
                      type="button"
                      className="text-rose-600 hover:underline"
                      onClick={() => void sendMessage("/help")}
                    >
                      /help
                    </button>{" "}
                    for commands.
                  </li>
                  <li>
                    Ask naturally — Evi thinks, calls tools, and can plot charts when an LLM is
                    configured on the project.
                  </li>
                </ul>
              </div>
            ) : null}

            {state.messages.map((message) => (
              <MessageBlock key={message.id} message={message} />
            ))}

            {state.loading && !state.messages.some((message) => message.streaming) ? (
              <div className="flex items-center gap-2 font-mono text-[11px] text-neutral-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Thought for a few seconds…
              </div>
            ) : null}

            {state.error ? (
              <div className="rounded border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700">
                {state.error}
              </div>
            ) : null}
          </div>

          <div className="relative shrink-0 border-t border-neutral-200 bg-[#e8ecf0] p-2">
            {commandMatches.length > 0 ? (
              <div
                className="absolute bottom-full left-2 right-2 mb-1 overflow-hidden rounded border border-neutral-200 bg-white shadow-lg"
                data-test="evi-commands"
              >
                <div className="flex items-center justify-between border-b border-neutral-100 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-wide text-neutral-400">
                  <span>commands</span>
                  <span>esc to cancel</span>
                </div>
                <ul>
                  {commandMatches.map((item) => (
                    <li key={item.cmd}>
                      <button
                        type="button"
                        className="flex w-full items-baseline gap-2 px-2.5 py-1.5 text-left font-mono text-[12px] hover:bg-sky-50"
                        onClick={() => {
                          setInput(item.cmd);
                          inputRef.current?.focus();
                        }}
                      >
                        <span className="text-rose-600">&gt;</span>
                        <span className="text-neutral-900">{item.cmd}</span>
                        <span className="text-neutral-500">{item.hint}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <form
              className="flex items-center gap-2 rounded border border-neutral-300 bg-white px-2.5 py-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                void sendMessage();
              }}
            >
              <span className="font-mono text-rose-600">&gt;</span>
              <input
                ref={inputRef}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && input.startsWith("/")) {
                    setInput("");
                  }
                }}
                placeholder="Send a message..."
                data-test="evi-input"
                className="min-w-0 flex-1 bg-transparent font-mono text-[12px] outline-none placeholder:text-neutral-400"
                disabled={!state.uiContext || state.loading}
              />
            </form>
          </div>
        </aside>
      </div>
    </>
  );
}
