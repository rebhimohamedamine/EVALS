"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Pin, X } from "lucide-react";
import type { MetricResultValue } from "./metric-results";

function humanize(key: string) {
  return key
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function renderDetail(value: unknown): ReactNode {
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) {
    return (
      <ul className="list-disc space-y-1 pl-5">
        {value.map((entry, index) => <li key={index}>{String(entry)}</li>)}
      </ul>
    );
  }
  if (typeof value === "object") {
    return (
      <div className="space-y-2">
        {Object.entries(value as Record<string, unknown>).map(([key, entry]) => (
          <div key={key}>
            <p className="font-medium text-gray-700">{humanize(key)}</p>
            <div className="mt-0.5 text-gray-600">{renderDetail(entry)}</div>
          </div>
        ))}
      </div>
    );
  }
  return <p className="whitespace-pre-wrap">{String(value)}</p>;
}

export function MetricResultCell({ value }: { value?: MetricResultValue }) {
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const [pinned, setPinned] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  function clearCloseTimer() {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }

  function placePanel(element: HTMLElement) {
    const rect = element.getBoundingClientRect();
    const width = Math.min(620, window.innerWidth - 24);
    const availableBelow = window.innerHeight - rect.bottom - 12;
    const top =
      availableBelow >= 360
        ? rect.bottom + 8
        : Math.max(12, rect.top - Math.min(620, window.innerHeight - 24) - 8);
    setPosition({
      top,
      left: Math.min(
        window.innerWidth - width - 12,
        Math.max(12, rect.left + rect.width / 2 - width / 2),
      ),
    });
  }

  function scheduleClose() {
    clearCloseTimer();
    if (pinned) return;
    closeTimer.current = setTimeout(() => setPosition(null), 180);
  }

  useEffect(() => {
    if (!pinned) return;
    function closeOnOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !panelRef.current?.contains(target)
      ) {
        setPinned(false);
        setPosition(null);
      }
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPinned(false);
        setPosition(null);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [pinned]);

  useEffect(() => () => clearCloseTimer(), []);

  if (!value) return null;

  const confidence = value.labels?.judge_confidence;
  const model = value.labels?.judge_model;
  const label = value.labels?.judge_label;
  const rationale = value.details?.rationale ?? value.details?.reasoning;
  const otherDetails = Object.fromEntries(
    Object.entries(value.details ?? {}).filter(
      ([key]) => key !== "rationale" && key !== "reasoning",
    ),
  );
  const normalizedDisplay = String(value.display).trim().toLowerCase();
  const pillClass =
    normalizedDisplay === "true"
      ? "bg-emerald-50 text-emerald-700"
      : normalizedDisplay === "false"
        ? "bg-red-50 text-red-700"
        : normalizedDisplay === "n/a"
          ? "bg-gray-100 text-gray-500"
          : "bg-gray-50 text-gray-700";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`rounded-md px-2.5 py-1 text-[11px] font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[#534AB7]/30 ${pillClass}`}
        onMouseEnter={(event) => {
          clearCloseTimer();
          placePanel(event.currentTarget);
        }}
        onMouseLeave={scheduleClose}
        onFocus={(event) => {
          clearCloseTimer();
          placePanel(event.currentTarget);
        }}
        onBlur={scheduleClose}
        onClick={(event) => {
          event.stopPropagation();
          clearCloseTimer();
          setPinned((current) => {
            const next = !current;
            if (next) placePanel(event.currentTarget);
            else setPosition(null);
            return next;
          });
        }}
        aria-expanded={Boolean(position)}
      >
        {value.display}
      </button>

      {position && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={panelRef}
              className="fixed z-[200] flex max-h-[calc(100vh-24px)] w-[min(620px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-gray-200 bg-white text-left font-normal shadow-2xl"
              style={position}
              role="dialog"
              aria-label={`${value.metricLabel ?? "Metric"} evaluation feedback`}
              onMouseEnter={clearCloseTimer}
              onMouseLeave={scheduleClose}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex shrink-0 items-start justify-between gap-4 border-b border-gray-100 px-5 py-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-violet-600">
                    {value.level ?? "Metric"}
                  </p>
                  <h3 className="mt-1 text-base font-semibold text-gray-950">
                    {value.metricLabel ?? "Evaluation Result"}
                  </h3>
                  <p className="mt-1 text-xs text-gray-500">
                    {value.version ?? "v1"}
                    {model ? ` · ${model}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    value.passed
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-red-100 text-red-700"
                  }`}>
                    {label ?? String(value.passed ?? "")}
                  </span>
                  <button
                    type="button"
                    className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                    onClick={() => {
                      setPinned(false);
                      setPosition(null);
                    }}
                    aria-label="Close metric feedback"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 overscroll-contain">
                <div>
                  <p className="text-sm leading-6 text-gray-700">
                    {value.detail ??
                      (typeof value.score === "number"
                        ? `The evaluator returned a score of ${(value.score * 100).toFixed(2)}%.`
                        : String(value.display))}
                  </p>
                  {confidence ? (
                    <p className="mt-2 text-xs text-gray-500">
                      Judge confidence: {(Number(confidence) * 100).toFixed(2)}%
                    </p>
                  ) : null}
                </div>

                {rationale ? (
                  <div className="mt-4 border-t border-gray-100 pt-4">
                    <h4 className="text-sm font-semibold text-gray-950">Rationale</h4>
                    <div className="mt-2 text-sm leading-6 text-gray-700">
                      {renderDetail(rationale)}
                    </div>
                  </div>
                ) : null}

                {Object.keys(otherDetails).length > 0 ? (
                  <div className="mt-4 border-t border-gray-100 pt-4 text-sm leading-6">
                    {renderDetail(otherDetails)}
                  </div>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-2 border-t border-gray-100 bg-gray-50 px-5 py-2.5 text-xs text-gray-500">
                <Pin className="h-3.5 w-3.5" />
                {pinned
                  ? "Pinned. Click outside or press Escape to close."
                  : "Move into this panel to scroll, or click the score to pin it."}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
