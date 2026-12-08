"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import type { DashboardSpan, ObservabilityTrace } from "@/types/observability";
import type { MetricResultValue } from "../metric-results";
import { flattenMetricItems } from "../TraceSessionInspector";
import { SpanKindIcon } from "./SpanKindIcon";
import { TimelineBar } from "./TimelineBar";
import { getDisplaySpanKind, getDisplaySpanLabel, getSpanKindStyle } from "./span-kind";
import { formatSpanDuration } from "./tree-model";
import { DetailCard, EvaluationCard, GroupedStepsCard, InputOutputCard, TokenUsageCard } from "./DetailCards";
import { FeedbackScoresTab } from "./FeedbackScoresTab";

type DetailTab = "details" | "attributes" | "events" | "feedback";

export function DetailPane({
  trace,
  span,
  groupItems,
  metricValues,
  barSegment,
  onSelectSpanId,
  onAskEvi,
}: {
  trace: ObservabilityTrace;
  span: DashboardSpan | null;
  groupItems: DashboardSpan[] | null;
  metricValues: Record<string, MetricResultValue> | undefined;
  barSegment?: { leftPct: number; widthPct: number };
  onSelectSpanId: (spanId: string) => void;
  onAskEvi: (seedMessage: string) => void;
}) {
  const [tab, setTab] = useState<DetailTab>("details");

  const kind = span ? getDisplaySpanKind(span) : groupItems ? "group" : "default";
  const name = span ? getDisplaySpanLabel(span) : groupItems ? `Context · ${groupItems.length} steps` : trace.model ? `Trace · ${trace.model}` : "Trace";
  const durationMs = span ? span.durationMs : groupItems ? groupItems.reduce((sum, item) => sum + item.durationMs, 0) : trace.durationMs;
  const isError = span ? span.status === "error" : groupItems ? groupItems.some((item) => item.status === "error") : trace.status === "error";
  const model = span && kind === "llm" ? span.attributes["llm.model_name"] ?? span.attributes.model ?? trace.model : trace.model;

  async function handleCopyId() {
    const id = span?.spanId ?? trace.traceId;
    try {
      await navigator.clipboard.writeText(id);
    } catch {
      // Clipboard permission denied/unavailable — nothing to recover from.
    }
  }

  const tabs: Array<{ id: DetailTab; label: string }> = [
    { id: "details", label: "Details" },
    { id: "attributes", label: "Attributes" },
    { id: "events", label: "Events" },
    { id: "feedback", label: "Feedback scores" },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header card */}
      <div className="px-4 pb-3 pt-3.5" style={{ borderBottom: "1px solid var(--line)" }}>
        <div className="flex items-start gap-2.5">
          <SpanKindIcon kind={kind} isError={isError} size={30} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[15px] font-semibold">{name}</h2>
              <span
                className="rounded-full px-1.5 py-px text-[11px] font-medium"
                style={{ background: "var(--mono)", color: "var(--muted)" }}
              >
                {getSpanKindStyle(kind).label}
              </span>
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: isError ? "#c62828" : "#2fa36b" }}
                aria-hidden="true"
              />
              <span className="sr-only">{isError ? "error" : "ok"}</span>
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[12px]" style={{ color: "var(--muted)" }}>
              {model ? <span className="truncate">{model}</span> : null}
              <span>{formatSpanDuration(durationMs)}</span>
              <button
                type="button"
                onClick={() => void handleCopyId()}
                className="inline-flex items-center gap-1 hover:underline"
                title="Copy id"
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span className="truncate font-mono">{(span?.spanId ?? trace.traceId).slice(0, 12)}…</span>
              </button>
            </div>
            {barSegment ? (
              <div className="mt-2">
                <TimelineBar leftPct={barSegment.leftPct} widthPct={barSegment.widthPct} color={getSpanKindStyle(kind).color} />
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 px-4 pt-2" role="tablist" style={{ borderBottom: "1px solid var(--line)" }}>
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className="relative px-2.5 pb-2 text-[13px] font-medium"
            style={{ color: tab === item.id ? "var(--text)" : "var(--muted)" }}
          >
            {item.label}
            {tab === item.id ? (
              <span className="absolute inset-x-0 bottom-0 h-[2px]" style={{ background: "var(--accent)" }} aria-hidden="true" />
            ) : null}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "details" ? (
          <div className="flex flex-col gap-3">
            {groupItems ? (
              <GroupedStepsCard items={groupItems} onSelectSpan={onSelectSpanId} />
            ) : span ? (
              <>
                <InputOutputCard title="Input" rawValue={span.attributes["input.value"]} onAskEvi={onAskEvi} />
                <InputOutputCard title="Output" rawValue={span.attributes["output.value"]} onAskEvi={onAskEvi} />
                {kind === "llm" ? <TokenUsageCard span={span} /> : null}
                <EvaluationCard metricItems={flattenMetricItems(metricValues)} />
              </>
            ) : (
              <>
                <InputOutputCard title="Input" rawValue={trace.input.prompt} onAskEvi={onAskEvi} />
                <InputOutputCard title="Output" rawValue={trace.output} onAskEvi={onAskEvi} />
                <DetailCard title="Token usage">
                  <div className="flex items-center gap-4 text-[13px]">
                    <div>
                      <div className="font-mono text-[15px] font-semibold">{(trace.promptTokens ?? 0).toLocaleString()}</div>
                      <div style={{ color: "var(--muted)" }}>Prompt</div>
                    </div>
                    <div>
                      <div className="font-mono text-[15px] font-semibold">{(trace.completionTokens ?? 0).toLocaleString()}</div>
                      <div style={{ color: "var(--muted)" }}>Completion</div>
                    </div>
                    <div>
                      <div className="font-mono text-[15px] font-semibold">{trace.totalTokens.toLocaleString()}</div>
                      <div style={{ color: "var(--muted)" }}>Total</div>
                    </div>
                  </div>
                </DetailCard>
                <EvaluationCard metricItems={flattenMetricItems(metricValues)} />
              </>
            )}
          </div>
        ) : null}

        {tab === "attributes" ? (
          span ? (
            Object.keys(span.attributes).length > 0 ? (
              <div className="divide-y rounded-lg border" style={{ borderColor: "var(--line)" }}>
                {Object.entries(span.attributes).map(([key, value]) => (
                  <div key={key} className="grid grid-cols-[minmax(0,160px)_minmax(0,1fr)] gap-3 px-3 py-2">
                    <span className="truncate font-mono text-[12px]" style={{ color: "var(--muted)" }} title={key}>
                      {key}
                    </span>
                    <span className="min-w-0 break-words font-mono text-[12.5px]">{value}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px]" style={{ color: "var(--muted)" }}>
                No attributes recorded for this span.
              </p>
            )
          ) : (
            <p className="text-[13px]" style={{ color: "var(--muted)" }}>
              Select a span to see its raw attributes.
            </p>
          )
        ) : null}

        {tab === "events" ? (
          span && span.events.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {span.events.map((event, index) => (
                <li key={index} className="rounded-lg border px-3 py-2" style={{ borderColor: "var(--line)" }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium">{event.name}</span>
                    <span className="font-mono text-[11.5px]" style={{ color: "var(--muted)" }}>
                      {new Date(event.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  {event.message ? (
                    <p className="mt-1 text-[12.5px]" style={{ color: "var(--muted)" }}>
                      {event.message}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px]" style={{ color: "var(--muted)" }}>
              No events recorded for this selection.
            </p>
          )
        ) : null}

        {tab === "feedback" ? <FeedbackScoresTab metrics={metricValues} /> : null}
      </div>
    </div>
  );
}
