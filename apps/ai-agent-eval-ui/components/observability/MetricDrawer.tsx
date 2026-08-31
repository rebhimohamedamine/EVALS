"use client";

import { useEffect } from "react";
import { BarChart3, X } from "lucide-react";

import type { MetricResultValue } from "@/components/observability/metric-results";
import { cn } from "@/lib/utils";

type MetricDrawerProps = {
  open: boolean;
  title?: string;
  subtitle?: string;
  metrics?: Record<string, MetricResultValue>;
  theme?: "light" | "dark";
  onClose: () => void;
};

function MetricEntry({
  metricKey,
  value,
  theme,
}: {
  metricKey: string;
  value: MetricResultValue;
  theme: "light" | "dark";
}) {
  return (
    <div
      className={cn(
        "rounded-xl border px-4 py-3",
        theme === "dark" ? "border-neutral-800 bg-[#111214]" : "border-gray-200 bg-white",
      )}
    >
      <p
        className={cn(
          "text-xs font-medium uppercase tracking-wide",
          theme === "dark" ? "text-neutral-500" : "text-gray-500",
        )}
      >
        {value.metricLabel ?? metricKey}
      </p>
      <p className={cn("mt-1 text-lg font-semibold", theme === "dark" ? "text-neutral-100" : "text-gray-900")}>
        {typeof value.display === "number" ? value.display.toFixed(3) : String(value.display)}
      </p>
      {typeof value.score === "number" ? (
        <p className={cn("mt-1 text-xs", theme === "dark" ? "text-neutral-500" : "text-gray-500")}>
          Score: {value.score.toFixed(3)}
        </p>
      ) : null}
      {value.passed !== undefined ? (
        <p className={cn("mt-1 text-xs", theme === "dark" ? "text-neutral-500" : "text-gray-500")}>
          {value.passed ? "Passed" : "Failed"}
        </p>
      ) : null}
      {value.detail ? (
        <p className={cn("mt-2 text-sm leading-6", theme === "dark" ? "text-neutral-400" : "text-gray-600")}>
          {value.detail}
        </p>
      ) : null}
    </div>
  );
}

export function MetricDrawer({
  open,
  title = "Metrics",
  subtitle = "Session metric results",
  metrics = {},
  theme = "light",
  onClose,
}: MetricDrawerProps) {
  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, open]);

  if (!open) return null;

  const entries = Object.entries(metrics);

  return (
    <div
      className="fixed inset-0 z-[130] bg-slate-950/20"
      role="presentation"
      onMouseDown={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="metric-drawer-title"
        className={cn(
          "absolute inset-y-0 right-0 flex w-full max-w-[480px] flex-col border-l shadow-xl",
          theme === "dark"
            ? "border-neutral-800 bg-[#111214] text-neutral-100"
            : "border-gray-200 bg-white text-gray-900",
        )}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header
          className={cn(
            "flex h-14 shrink-0 items-center justify-between gap-4 border-b px-5",
            theme === "dark" ? "border-neutral-800 bg-[#101113]" : "border-gray-200 bg-white",
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            <span
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-md",
                theme === "dark" ? "bg-sky-950 text-sky-300" : "bg-sky-50 text-sky-700",
              )}
            >
              <BarChart3 className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="metric-drawer-title"
                className={cn(
                  "truncate text-base font-medium",
                  theme === "dark" ? "text-neutral-100" : "text-gray-950",
                )}
              >
                {title}
              </h2>
              <p className={cn("text-[13px]", theme === "dark" ? "text-neutral-500" : "text-gray-500")}>
                {subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition",
              theme === "dark"
                ? "border-neutral-700 bg-neutral-900 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
                : "border-gray-200 bg-white text-gray-500 hover:bg-gray-100 hover:text-gray-900",
            )}
            aria-label="Close metrics panel"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {entries.length > 0 ? (
            <div className="space-y-3">
              {entries.map(([key, value]) => (
                <MetricEntry key={key} metricKey={key} value={value} theme={theme} />
              ))}
            </div>
          ) : (
            <p className={cn("text-sm", theme === "dark" ? "text-neutral-500" : "text-gray-500")}>
              No metric results for this selection.
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
