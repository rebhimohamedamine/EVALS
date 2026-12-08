"use client";

import { useState } from "react";
import { CalendarRange, Check, Moon, Share2, Sun } from "lucide-react";
import type { AgentMapTheme } from "./theme";

type TimeRange = "1h" | "24h" | "7d" | "30d" | "all";

const TIME_RANGE_LABEL: Record<TimeRange, string> = {
  "1h": "Last hour",
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  all: "All time",
};

type AgentMapHeaderProps = {
  compareEnabled: boolean;
  onToggleCompare: () => void;
  timeRange: TimeRange;
  onTimeRangeChange: (value: TimeRange) => void;
  theme: AgentMapTheme;
  onToggleTheme: () => void;
};

export function AgentMapHeader({
  compareEnabled,
  onToggleCompare,
  timeRange,
  onTimeRangeChange,
  theme,
  onToggleTheme,
}: AgentMapHeaderProps) {
  const [shareState, setShareState] = useState<"idle" | "copied">("idle");

  async function copyShareLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShareState("copied");
      window.setTimeout(() => setShareState("idle"), 1600);
    } catch {
      setShareState("idle");
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-[22px] font-semibold tracking-tight" style={{ color: "var(--text)" }}>
        Agent map
      </h1>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={compareEnabled}
          onClick={onToggleCompare}
          className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[12.5px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: "var(--line)", color: "var(--text)" }}
        >
          <span
            className="relative inline-flex h-4 w-7 shrink-0 rounded-full transition-colors"
            style={{ backgroundColor: compareEnabled ? "var(--accent)" : "var(--line2)" }}
            aria-hidden="true"
          >
            <span
              className="absolute top-0.5 h-3 w-3 rounded-full bg-white transition-transform"
              style={{ transform: compareEnabled ? "translateX(14px)" : "translateX(2px)" }}
            />
          </span>
          Compare to previous
        </button>

        <label className="sr-only" htmlFor="agent-map-version">
          Version
        </label>
        <select
          id="agent-map-version"
          disabled
          aria-disabled="true"
          title="Version tracking isn't captured on traces yet"
          value="all"
          onChange={() => {}}
          className="rounded-lg border px-2.5 py-1.5 text-[12.5px] font-medium disabled:cursor-not-allowed disabled:opacity-60"
          style={{ borderColor: "var(--line)", color: "var(--text)", backgroundColor: "var(--card)" }}
        >
          <option value="all">Version: All</option>
        </select>

        <label className="sr-only" htmlFor="agent-map-range">
          Date range
        </label>
        <div
          className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5"
          style={{ borderColor: "var(--line)" }}
        >
          <CalendarRange className="h-3.5 w-3.5" style={{ color: "var(--muted)" }} aria-hidden="true" />
          <select
            id="agent-map-range"
            value={timeRange}
            onChange={(event) => onTimeRangeChange(event.target.value as TimeRange)}
            className="bg-transparent text-[12.5px] font-medium focus-visible:outline-none"
            style={{ color: "var(--text)" }}
          >
            {Object.entries(TIME_RANGE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: "var(--line)", color: "var(--muted)" }}
        >
          {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        <button
          type="button"
          onClick={() => void copyShareLink()}
          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-white"
          style={{ backgroundColor: "var(--accent)" }}
        >
          {shareState === "copied" ? <Check className="h-3.5 w-3.5" /> : <Share2 className="h-3.5 w-3.5" />}
          {shareState === "copied" ? "Copied" : "Share"}
        </button>
      </div>
    </div>
  );
}
