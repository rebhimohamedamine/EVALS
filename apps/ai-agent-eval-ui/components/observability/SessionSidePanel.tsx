"use client";

import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  MessageSquare,
  Moon,
  Sun,
  X,
} from "lucide-react";

import { AnnotationDrawer } from "@/components/annotations/AnnotationDrawer";
import { MetricDrawer } from "@/components/observability/MetricDrawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  formatDuration,
  formatTimestamp,
  getTraceConversation,
} from "@/lib/observability/conversation";
import { cn } from "@/lib/utils";
import type { MetricResultValue } from "@/components/observability/metric-results";
import type { DashboardTraceDetail, ObservabilityTrace } from "@/types/observability";

type SessionSidePanelProps = {
  sessionId: string;
  traces: ObservabilityTrace[];
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>;
  activeTraceId: string;
  focus: "session" | "trace";
  theme?: "light" | "dark";
  sessionMetrics?: Record<string, MetricResultValue>;
  traceMetricsByTraceId?: Record<string, Record<string, MetricResultValue>>;
  sessionNavigation?: Array<{ sessionId: string; representativeTraceId: string }>;
  onClose: () => void;
  onToggleTheme?: () => void;
  onNavigateToTrace: (traceId: string) => void;
  onNavigateToSession: (sessionId: string, representativeTraceId: string) => void;
  onOpenFullPage?: (traceId: string) => void;
};

type ContentTab = "messages" | "feedback";

type AnnotationTarget = {
  traceId: string;
  spanId?: string | null;
  title: string;
};

type MetricTarget = {
  title: string;
  subtitle: string;
  metrics: Record<string, MetricResultValue>;
};

function ConversationTurn({
  trace,
  detail,
  metricValues,
  theme,
  showTraceHeader,
  onOpenTrace,
  onAnnotate,
  onOpenMetrics,
}: {
  trace: ObservabilityTrace;
  detail: DashboardTraceDetail | null;
  metricValues?: Record<string, MetricResultValue>;
  theme: "light" | "dark";
  showTraceHeader: boolean;
  onOpenTrace: () => void;
  onAnnotate: (target: AnnotationTarget) => void;
  onOpenMetrics: (target: MetricTarget) => void;
}) {
  const conversation = getTraceConversation(trace, detail);
  const metricEntries = metricValues ? Object.entries(metricValues) : [];

  return (
    <article className="space-y-3">
      {showTraceHeader ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={cn("text-xs font-medium", theme === "dark" ? "text-neutral-500" : "text-gray-500")}>
            Trace {trace.traceId.slice(0, 12)}…
          </p>
          <div className="flex flex-wrap gap-2">
            <Badge
              className={cn(
                "rounded-md px-2 py-0.5 text-[11px] font-medium",
                trace.status === "ok"
                  ? theme === "dark"
                    ? "bg-emerald-950 text-emerald-300"
                    : "bg-emerald-50 text-emerald-700"
                  : theme === "dark"
                    ? "bg-red-950 text-red-300"
                    : "bg-red-50 text-red-700",
              )}
            >
              {trace.status}
            </Badge>
            <Badge
              className={cn(
                "rounded-full px-2 py-0.5 text-[11px]",
                theme === "dark" ? "bg-neutral-800 text-neutral-300" : "bg-slate-100 text-slate-700",
              )}
            >
              {formatDuration(trace.durationMs)}
            </Badge>
          </div>
        </div>
      ) : null}

      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#534AB7] px-4 py-3 text-sm leading-6 text-white">
          {conversation.question}
        </div>
      </div>

      <div className="space-y-2">
        <p className={cn("whitespace-pre-wrap text-sm leading-[1.65]", theme === "dark" ? "text-neutral-100" : "text-gray-900")}>
          {conversation.answer}
        </p>

        {metricEntries.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {metricEntries.slice(0, 4).map(([key, value]) => (
              <Badge
                key={key}
                className={cn(
                  "rounded-md px-2 py-0.5 text-[11px] font-medium",
                  theme === "dark" ? "bg-neutral-800 text-neutral-300" : "bg-gray-100 text-gray-700",
                )}
              >
                {key}: {typeof value.display === "number" ? value.display.toFixed(2) : String(value.display)}
              </Badge>
            ))}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() =>
              onAnnotate({
                traceId: trace.traceId,
                spanId: conversation.assistantSpan?.spanId,
                title: "Annotate response",
              })
            }
            className={cn(
              "inline-flex items-center gap-1 text-xs font-medium transition hover:underline",
              theme === "dark" ? "text-neutral-400 hover:text-neutral-200" : "text-gray-500 hover:text-gray-800",
            )}
          >
            Annotate
          </button>
          <button
            type="button"
            onClick={() =>
              onOpenMetrics({
                title: "Trace metrics",
                subtitle: trace.traceId,
                metrics: metricValues ?? {},
              })
            }
            className={cn(
              "inline-flex items-center gap-1 text-xs font-medium transition hover:underline",
              theme === "dark" ? "text-neutral-400 hover:text-neutral-200" : "text-gray-500 hover:text-gray-800",
            )}
          >
            Metrics
          </button>
          <button
            type="button"
            onClick={onOpenTrace}
            className={cn(
              "inline-flex items-center gap-1 text-xs font-medium transition hover:underline",
              theme === "dark" ? "text-violet-300 hover:text-violet-200" : "text-[#534AB7] hover:text-[#433aa0]",
            )}
          >
            Trace
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </article>
  );
}

export function SessionSidePanel({
  sessionId,
  traces,
  traceDetailsByTraceId,
  activeTraceId,
  focus,
  theme = "light",
  sessionMetrics,
  traceMetricsByTraceId = {},
  sessionNavigation = [],
  onClose,
  onToggleTheme,
  onNavigateToTrace,
  onNavigateToSession,
  onOpenFullPage,
}: SessionSidePanelProps) {
  const [activeTab, setActiveTab] = useState<ContentTab>("messages");
  const [annotationTarget, setAnnotationTarget] = useState<AnnotationTarget | null>(null);
  const [metricTarget, setMetricTarget] = useState<MetricTarget | null>(null);

  const orderedTraces = useMemo(() => {
    return [...traces].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
  }, [traces]);

  const visibleTraces = useMemo(() => {
    if (focus === "trace") {
      return orderedTraces.filter((trace) => trace.traceId === activeTraceId);
    }
    return orderedTraces;
  }, [activeTraceId, focus, orderedTraces]);

  const totalDuration = orderedTraces.reduce((total, trace) => total + trace.durationMs, 0);
  const totalTokens = orderedTraces.reduce((total, trace) => total + trace.totalTokens, 0);
  const messageCount = orderedTraces.length;
  const lastTrace = orderedTraces[orderedTraces.length - 1] ?? null;

  const currentSessionIndex = sessionNavigation.findIndex((row) => row.sessionId === sessionId);
  const previousSession =
    currentSessionIndex > 0 ? sessionNavigation[currentSessionIndex - 1] : null;
  const nextSession =
    currentSessionIndex >= 0 && currentSessionIndex < sessionNavigation.length - 1
      ? sessionNavigation[currentSessionIndex + 1]
      : null;

  const feedbackEntries = useMemo(() => Object.entries(sessionMetrics ?? {}), [sessionMetrics]);

  const defaultAnnotationTarget: AnnotationTarget | null = useMemo(() => {
    const trace = visibleTraces[visibleTraces.length - 1] ?? orderedTraces[orderedTraces.length - 1];
    if (!trace) return null;
    const detail = traceDetailsByTraceId[trace.traceId] ?? null;
    const conversation = getTraceConversation(trace, detail);
    return {
      traceId: trace.traceId,
      spanId: conversation.assistantSpan?.spanId,
      title: "Annotate session",
    };
  }, [orderedTraces, traceDetailsByTraceId, visibleTraces]);

  const defaultMetricTarget: MetricTarget = useMemo(
    () => ({
      title: "Session metrics",
      subtitle: sessionId,
      metrics: sessionMetrics ?? {},
    }),
    [sessionId, sessionMetrics],
  );

  return (
    <>
      <div className="flex h-full max-h-screen min-h-0 flex-col overflow-hidden pl-5">
        <div
          className={cn(
            "flex shrink-0 items-start justify-between gap-3 border-b px-4 py-3 pr-3",
            theme === "dark" ? "border-neutral-800 bg-[#101113]" : "border-gray-200 bg-white",
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <MessageSquare className={cn("h-4 w-4 shrink-0", theme === "dark" ? "text-neutral-400" : "text-gray-500")} />
            <div className="min-w-0">
              <p className={cn("text-[10px] font-semibold uppercase tracking-[0.18em]", theme === "dark" ? "text-neutral-500" : "text-gray-500")}>
                {focus === "session" ? "Session" : "Trace"}
              </p>
              <p className={cn("truncate text-sm font-semibold", theme === "dark" ? "text-neutral-100" : "text-gray-900")}>
                {focus === "session" ? sessionId : activeTraceId}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {focus === "session" && sessionNavigation.length > 1 ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!previousSession}
                  className="h-8 w-8"
                  onClick={() =>
                    previousSession &&
                    onNavigateToSession(previousSession.sessionId, previousSession.representativeTraceId)
                  }
                  aria-label="Previous session"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!nextSession}
                  className="h-8 w-8"
                  onClick={() =>
                    nextSession && onNavigateToSession(nextSession.sessionId, nextSession.representativeTraceId)
                  }
                  aria-label="Next session"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </>
            ) : null}
            {onOpenFullPage && activeTraceId ? (
              <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => onOpenFullPage(activeTraceId)}>
                Traces
                <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            ) : null}
            {onToggleTheme ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={onToggleTheme}
                aria-label="Toggle theme"
              >
                {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={onClose}
              aria-label="Close session panel"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div
          className={cn(
            "flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2",
            theme === "dark" ? "border-neutral-800 bg-[#0d0d0e]" : "border-gray-100 bg-gray-50",
          )}
        >
          <p className={cn("text-xs font-medium", theme === "dark" ? "text-neutral-400" : "text-gray-600")}>
            Inspect
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8"
              onClick={() => setMetricTarget(defaultMetricTarget)}
            >
              Metrics
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8"
              onClick={() => setAnnotationTarget(defaultAnnotationTarget)}
              disabled={!defaultAnnotationTarget}
            >
              Annotate
            </Button>
          </div>
        </div>

        <div
          className={cn(
            "flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2 text-xs",
            theme === "dark" ? "border-neutral-800 text-neutral-400" : "border-gray-200 text-gray-600",
          )}
        >
          <span>{lastTrace ? formatTimestamp(lastTrace.createdAt) : "—"}</span>
          <span>{messageCount} messages</span>
          <span>{formatDuration(totalDuration)}</span>
          <span>{totalTokens.toLocaleString()} tokens</span>
          {feedbackEntries.length > 0 ? <span>{feedbackEntries.length} scores</span> : null}
        </div>

        <div className="shrink-0 px-4 pt-3">
          <div className={cn("grid grid-cols-2 rounded-lg p-1", theme === "dark" ? "bg-neutral-900" : "bg-gray-100")}>
            {(["messages", "feedback"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={cn(
                  "h-8 rounded-md text-xs font-medium transition",
                  activeTab === tab
                    ? theme === "dark"
                      ? "bg-neutral-800 text-neutral-100"
                      : "bg-white text-gray-950 shadow-sm"
                    : theme === "dark"
                      ? "text-neutral-500 hover:text-neutral-300"
                      : "text-gray-600 hover:text-gray-900",
                )}
              >
                {tab === "messages" ? "Messages" : "Feedback scores"}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {activeTab === "messages" ? (
            <div className="space-y-8">
              {visibleTraces.map((trace) => (
                <ConversationTurn
                  key={trace.traceId}
                  trace={trace}
                  detail={traceDetailsByTraceId[trace.traceId] ?? null}
                  metricValues={
                    focus === "trace"
                      ? traceMetricsByTraceId[trace.traceId] ?? sessionMetrics
                      : traceMetricsByTraceId[trace.traceId]
                  }
                  theme={theme}
                  showTraceHeader={focus === "session" && visibleTraces.length > 1}
                  onOpenTrace={() => onNavigateToTrace(trace.traceId)}
                  onAnnotate={setAnnotationTarget}
                  onOpenMetrics={setMetricTarget}
                />
              ))}

              {visibleTraces.length === 0 ? (
                <p className={cn("text-sm", theme === "dark" ? "text-neutral-500" : "text-gray-500")}>
                  No messages in this session.
                </p>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              {feedbackEntries.length > 0 ? (
                feedbackEntries.map(([key, value]) => (
                  <div
                    key={key}
                    className={cn(
                      "rounded-xl border px-4 py-3",
                      theme === "dark" ? "border-neutral-800 bg-[#111214]" : "border-gray-200 bg-white",
                    )}
                  >
                    <p className={cn("text-xs font-medium uppercase tracking-wide", theme === "dark" ? "text-neutral-500" : "text-gray-500")}>
                      {key}
                    </p>
                    <p className={cn("mt-1 text-lg font-semibold", theme === "dark" ? "text-neutral-100" : "text-gray-900")}>
                      {typeof value.display === "number" ? value.display.toFixed(3) : String(value.display)}
                    </p>
                    {value.detail ? (
                      <p className={cn("mt-2 text-sm", theme === "dark" ? "text-neutral-400" : "text-gray-600")}>
                        {value.detail}
                      </p>
                    ) : null}
                  </div>
                ))
              ) : (
                <p className={cn("text-sm", theme === "dark" ? "text-neutral-500" : "text-gray-500")}>
                  No feedback scores for this session.
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      <AnnotationDrawer
        open={annotationTarget !== null}
        traceId={annotationTarget?.traceId ?? ""}
        spanId={annotationTarget?.spanId}
        title={annotationTarget?.title ?? "Annotate"}
        theme={theme}
        onClose={() => setAnnotationTarget(null)}
      />

      <MetricDrawer
        open={metricTarget !== null}
        title={metricTarget?.title ?? "Metrics"}
        subtitle={metricTarget?.subtitle ?? sessionId}
        metrics={metricTarget?.metrics ?? {}}
        theme={theme}
        onClose={() => setMetricTarget(null)}
      />
    </>
  );
}
