"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Bot, Copy, DollarSign, ListOrdered, MessageSquarePlus, Scale, X } from "lucide-react";
import type {
  MetricFeedbackContext,
  MetricFeedbackPageState,
  MetricResultValue,
} from "./metric-results";

const POPOVER_WIDTH = 340;
const POPOVER_MAX_HEIGHT = 480;
const VIEWPORT_GUTTER = 12;

function renderScalar(value: unknown) {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function firstNumber(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim().length > 0) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }

  return null;
}

function firstString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }

  return null;
}

function formatCost(value: number | null) {
  if (value === null) return null;
  return `$${value.toFixed(value < 0.01 ? 4 : 2)}`;
}

function getEvidence(details: Record<string, unknown> | undefined) {
  if (!details) return [];
  const value =
    details.evidence ??
    details.evidences ??
    details.supporting_evidence ??
    details.supportingEvidence ??
    details.references ??
    details.context;

  if (value === undefined || value === null || value === "") return [];
  return Array.isArray(value) ? value : [value];
}

function getRationaleText(value: MetricResultValue) {
  return renderScalar(value.details?.rationale ?? value.details?.reasoning);
}

function splitRationale(value: unknown) {
  if (Array.isArray(value)) {
    return value.map(renderScalar).filter(Boolean);
  }

  const text = renderScalar(value).trim();
  if (!text) return [];

  const stepMatches = text.match(/\b(?:step\s*)?\d+[\).:]\s+[\s\S]*?(?=\s+\b(?:step\s*)?\d+[\).:]\s+|$)/gi);
  if (stepMatches && stepMatches.length > 1) {
    return stepMatches.map((entry) => entry.replace(/^\d+[\).:]\s*/, "").trim());
  }

  return text
    .split(/\n+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function badgeClass(value: MetricResultValue) {
  const display = String(value.display).trim().toLowerCase();
  if (value.passed === true || display === "true" || display === "pass" || display === "passed") {
    return "bg-emerald-100 text-emerald-700";
  }
  if (value.passed === false || display === "false" || display === "fail" || display === "failed") {
    return "bg-red-100 text-red-700";
  }
  return "bg-amber-100 text-amber-800";
}

function triggerPillClass(value: MetricResultValue) {
  const display = String(value.display).trim().toLowerCase();
  if (display === "true" || display === "pass" || display === "passed") {
    return "bg-emerald-50 text-emerald-700";
  }
  if (display === "false" || display === "fail" || display === "failed") {
    return "bg-red-50 text-red-700";
  }
  if (display === "n/a") {
    return "bg-gray-100 text-gray-500";
  }
  return "bg-gray-50 text-gray-700";
}

function buildTraceHref(context?: MetricFeedbackContext) {
  if (!context?.projectId) return null;
  const traceId =
    context.traceId ??
    (context.entityLevel === "trace" ? context.entityId : null);
  if (!traceId) return null;

  const params = new URLSearchParams();
  if (context.entityLevel === "session") params.set("sessionId", context.entityId);
  if (context.spanId) params.set("spanId", context.spanId);
  const suffix = params.toString() ? `?${params.toString()}` : "";

  return `/dashboard/projects/${encodeURIComponent(context.projectId)}/traces/${encodeURIComponent(traceId)}${suffix}`;
}

function buildFeedbackStorageKey(context: MetricFeedbackContext) {
  return [
    "metric-feedback",
    context.projectId,
    context.sourceId,
    context.entityLevel,
    context.entityId,
    context.metricName,
    context.spanId ?? "",
  ].join(":");
}

function getOtherDetails(details: Record<string, unknown> | undefined) {
  if (!details) return [];
  const hiddenKeys = new Set([
    "rationale",
    "reasoning",
    "evidence",
    "evidences",
    "supporting_evidence",
    "supportingEvidence",
    "references",
    "context",
    "judge_confidence",
    "judge_model",
    "cost",
    "estimated_cost",
    "judge_cost",
    "judge_count",
    "judges",
    "num_judges",
  ]);

  return Object.entries(details).filter(([key, value]) => !hiddenKeys.has(key) && value !== undefined && value !== null && value !== "");
}

function EvidenceSnippet({ value }: { value: unknown }) {
  const [expanded, setExpanded] = useState(false);
  const text = renderScalar(value);
  const isLong = text.split("\n").length > 3 || text.length > 220;

  return (
    <div>
      <pre
        className={`w-full rounded-sm border border-gray-200 bg-gray-50 px-2 py-1 font-mono text-[12px] leading-5 text-gray-700 ${
          expanded || !isLong ? "whitespace-pre-wrap" : "line-clamp-3 whitespace-pre-wrap"
        }`}
      >
        {text}
      </pre>
      {isLong ? (
        <button
          type="button"
          className="mt-1 text-[12px] font-medium text-gray-500 hover:text-gray-900"
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? "Show less ↑" : "Show more ↓"}
        </button>
      ) : null}
    </div>
  );
}

export function MetricResultCell({
  value,
  feedbackContext,
  subjectInput,
  subjectOutput,
}: {
  value?: MetricResultValue;
  feedbackContext?: MetricFeedbackContext;
  subjectInput?: unknown;
  subjectOutput?: unknown;
}) {
  const router = useRouter();
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const [suppressed, setSuppressed] = useState(false);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const pointerInsideTrigger = useRef(false);
  const pointerInsidePanel = useRef(false);

  function clearOpenTimer() {
    if (openTimer.current) {
      clearTimeout(openTimer.current);
      openTimer.current = null;
    }
  }

  function clearCloseTimer() {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }

  function placePanel(element: HTMLElement) {
    const rect = element.getBoundingClientRect();
    const opensUp = rect.top + rect.height / 2 > window.innerHeight / 2;
    const left = Math.min(
      window.innerWidth - POPOVER_WIDTH - VIEWPORT_GUTTER,
      Math.max(VIEWPORT_GUTTER, rect.left),
    );
    const top = opensUp
      ? Math.max(VIEWPORT_GUTTER, rect.top - POPOVER_MAX_HEIGHT)
      : Math.min(
          window.innerHeight - POPOVER_MAX_HEIGHT - VIEWPORT_GUTTER,
          rect.bottom,
        );

    setPosition({
      top: Math.max(VIEWPORT_GUTTER, top),
      left,
    });
  }

  function scheduleOpen(element: HTMLElement) {
    if (suppressed) return;
    clearCloseTimer();
    clearOpenTimer();
    openTimer.current = setTimeout(() => placePanel(element), 300);
  }

  function scheduleClose() {
    clearOpenTimer();
    clearCloseTimer();
    closeTimer.current = setTimeout(() => {
      if (!pointerInsideTrigger.current && !pointerInsidePanel.current) {
        setPosition(null);
      }
    }, 80);
  }

  useEffect(() => {
    if (!position) return;

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPosition(null);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [position]);

  useEffect(() => {
    if (!suppressed) return;

    function releaseSuppression(event: MouseEvent) {
      const target = event.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !panelRef.current?.contains(target)
      ) {
        setSuppressed(false);
      }
    }

    document.addEventListener("mousedown", releaseSuppression);
    return () => document.removeEventListener("mousedown", releaseSuppression);
  }, [suppressed]);

  useEffect(() => {
    return () => {
      clearOpenTimer();
      clearCloseTimer();
    };
  }, []);

  const evidence = useMemo(() => getEvidence(value?.details), [value?.details]);

  if (!value) return null;

  const rationaleValue = value.details?.rationale ?? value.details?.reasoning;
  const rationaleItems = splitRationale(rationaleValue);
  const rationaleText = getRationaleText(value);
  const confidence = firstNumber(value.labels?.judge_confidence, value.details?.judge_confidence);
  const judgeModel = firstString(value.labels?.judge_model, value.details?.judge_model);
  const cost = firstNumber(
    value.labels?.cost,
    value.labels?.estimated_cost,
    value.labels?.judge_cost,
    value.details?.cost,
    value.details?.estimated_cost,
    value.details?.judge_cost,
  );
  const judgeCount = firstNumber(
    value.labels?.judge_count,
    value.labels?.judges,
    value.labels?.num_judges,
    value.details?.judge_count,
    value.details?.judges,
    value.details?.num_judges,
  );
  const otherDetails = getOtherDetails(value.details);
  const traceHref = buildTraceHref(feedbackContext);
  const scoreSummary =
    value.detail ??
    (typeof value.score === "number"
      ? `The evaluator returned a score of ${(value.score * 100).toFixed(2)}%.`
      : String(value.display));

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`rounded-md px-2.5 py-1 text-[11px] font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[#534AB7]/30 ${triggerPillClass(value)}`}
        onMouseEnter={(event) => {
          pointerInsideTrigger.current = true;
          scheduleOpen(event.currentTarget);
        }}
        onMouseLeave={() => {
          pointerInsideTrigger.current = false;
          scheduleClose();
        }}
        onFocus={(event) => scheduleOpen(event.currentTarget)}
        onBlur={() => {
          pointerInsideTrigger.current = false;
          scheduleClose();
        }}
        onClick={(event) => {
          event.stopPropagation();
          if (suppressed) return;
          clearOpenTimer();
          placePanel(event.currentTarget);
        }}
        aria-expanded={Boolean(position)}
      >
        {value.display}
      </button>

      {position && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={panelRef}
              className="fixed z-[90] flex w-[340px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[var(--border-radius-lg,0.75rem)] border border-[var(--color-border-secondary,#e5e7eb)] bg-[var(--color-background-primary,#fff)] text-left font-normal shadow-[0_4px_16px_rgba(0,0,0,0.10)]"
              style={{
                top: position.top,
                left: position.left,
                maxHeight: POPOVER_MAX_HEIGHT,
                borderWidth: 0.5,
              }}
              role="dialog"
              aria-label={`${value.metricLabel ?? "Metric"} result`}
              onMouseEnter={() => {
                pointerInsidePanel.current = true;
                clearCloseTimer();
              }}
              onMouseLeave={() => {
                pointerInsidePanel.current = false;
                scheduleClose();
              }}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="sticky top-0 z-10 flex h-9 shrink-0 items-center justify-between gap-3 border-b border-[var(--color-border-secondary,#e5e7eb)] bg-[var(--color-background-primary,#fff)] px-[14px] py-3" style={{ borderBottomWidth: 0.5 }}>
                <h3 className="truncate text-[13px] font-medium leading-none text-gray-950">
                  {value.metricLabel ?? "Evaluation Result"}
                </h3>
                <button
                  type="button"
                  className="flex h-4 w-4 shrink-0 items-center justify-center text-gray-400 hover:text-gray-700"
                  onClick={() => {
                    setPosition(null);
                    setSuppressed(true);
                  }}
                  aria-label="Dismiss metric result"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="sticky top-9 z-10 flex shrink-0 items-center gap-2 border-b border-[var(--color-border-secondary,#e5e7eb)] bg-[var(--color-background-primary,#fff)] px-[14px] py-[10px]" style={{ borderBottomWidth: 0.5 }}>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${badgeClass(value)}`}>
                  {value.labels?.judge_label ?? String(value.display)}
                </span>
                {confidence !== null ? (
                  <span className="text-[12px] leading-4 text-gray-500">
                    Judge confidence: {(confidence * 100).toFixed(2)}%
                  </span>
                ) : null}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-[14px] py-[14px] text-[13px] leading-[1.6] text-gray-800 [scrollbar-width:thin]">
                {(judgeModel || formatCost(cost) || judgeCount !== null) ? (
                  <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-4 text-gray-500">
                    {judgeModel ? (
                      <span className="inline-flex items-center gap-1">
                        <Bot className="h-3.5 w-3.5" />
                        {judgeModel}
                      </span>
                    ) : null}
                    {formatCost(cost) ? (
                      <span className="inline-flex items-center gap-1">
                        <DollarSign className="h-3.5 w-3.5" />
                        {formatCost(cost)}
                      </span>
                    ) : null}
                    {judgeCount !== null ? (
                      <span className="inline-flex items-center gap-1">
                        <Scale className="h-3.5 w-3.5" />
                        {judgeCount} judge{judgeCount === 1 ? "" : "s"}
                      </span>
                    ) : null}
                  </div>
                ) : null}

                <p className="whitespace-pre-wrap">{scoreSummary}</p>

                {rationaleItems.length > 0 ? (
                  <section className="mt-4">
                    <h4 className="mb-2 flex items-center gap-1.5 text-[12px] font-medium leading-4 text-gray-500">
                      <ListOrdered className="h-3.5 w-3.5" />
                      Rationale
                    </h4>
                    <ol className="list-decimal space-y-1.5 pl-5">
                      {rationaleItems.map((item, index) => (
                        <li key={index} className="whitespace-pre-wrap">
                          {item}
                        </li>
                      ))}
                    </ol>
                  </section>
                ) : null}

                {evidence.length > 0 ? (
                  <section className="mt-4">
                    <h4 className="mb-2 text-[12px] font-medium leading-4 text-gray-500">
                      Evidence
                    </h4>
                    <div className="space-y-2">
                      {evidence.map((entry, index) => (
                        <EvidenceSnippet key={index} value={entry} />
                      ))}
                    </div>
                  </section>
                ) : null}

                {otherDetails.length > 0 ? (
                  <section className="mt-4">
                    <h4 className="mb-2 text-[12px] font-medium leading-4 text-gray-500">
                      Details
                    </h4>
                    <div className="space-y-2">
                      {otherDetails.map(([key, entry]) => (
                        <div key={key}>
                          <p className="mb-1 text-[12px] font-medium text-gray-500">
                            {key.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())}
                          </p>
                          <EvidenceSnippet value={entry} />
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}
              </div>

              <div className="sticky bottom-0 z-10 shrink-0 border-t border-[var(--color-border-secondary,#e5e7eb)] bg-[var(--color-background-primary,#fff)] px-[14px] py-2" style={{ borderTopWidth: 0.5 }}>
                {feedbackContext ? (
                  <button
                    type="button"
                    className="mb-2 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 text-[13px] font-semibold text-white transition hover:bg-violet-700"
                    onClick={() => {
                      const storageKey = buildFeedbackStorageKey(feedbackContext);
                      const payload: MetricFeedbackPageState = {
                        context: feedbackContext,
                        value,
                        subjectInput,
                        subjectOutput,
                      };
                      window.sessionStorage.setItem(storageKey, JSON.stringify(payload));
                      setPosition(null);
                      router.push(
                        `/dashboard/projects/${encodeURIComponent(feedbackContext.projectId)}/observability/${encodeURIComponent(feedbackContext.sourceId)}/feedback?state=${encodeURIComponent(storageKey)}`,
                      );
                    }}
                  >
                    <MessageSquarePlus className="h-4 w-4" />
                    Add feedback
                  </button>
                ) : null}
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={!traceHref}
                    className="text-[12px] font-medium text-gray-600 hover:text-gray-950 disabled:cursor-not-allowed disabled:opacity-40"
                    onClick={() => {
                      if (traceHref) router.push(traceHref);
                    }}
                  >
                    Open in trace →
                  </button>
                  <button
                    type="button"
                    className="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                    onClick={() => void navigator.clipboard?.writeText(rationaleText || scoreSummary)}
                    aria-label="Copy rationale"
                    title="Copy rationale"
                  >
                    <Copy className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
