"use client";

import { useState } from "react";
import { RouteStopIcon } from "./RouteStopIcon";
import { OtherRoutesPanel } from "./OtherRoutesPanel";
import { formatCount, formatMs, formatPct, formatPct1 } from "./format";
import type { AgentRoute, RouteMetricMode } from "./types";

const COL_WIDTH = 176;
const STOP_SIZE = 36;
const LINE_Y = 56;
const SKIP_ARC_HEIGHT = 26;
// Must clear the stop's own icon + name + sub-label stack below the line
// (circle bottom at LINE_Y + STOP_SIZE/2, plus ~40px of label text) before
// the "Ended" branch starts, or the two visually collide.
const ENDED_DROP = 86;

const METRIC_OPTIONS: { key: RouteMetricMode; label: string }[] = [
  { key: "runs", label: "Runs" },
  { key: "failures", label: "Failures" },
  { key: "latency", label: "Latency" },
  { key: "cost", label: "Cost" },
];

function stopSubLabel(stop: AgentRoute["stops"][number], mode: RouteMetricMode): string {
  if (mode === "runs") return `${formatCount(stop.calls)} calls`;
  if (mode === "failures") return stop.failureCount > 0 ? `${formatPct(stop.failureRate)} fail` : "0% fail";
  if (mode === "latency") return stop.avgLatencyMs !== null ? `${formatMs(stop.avgLatencyMs)} avg` : "[— ms]";
  return stop.avgCostUsd !== null ? `$${stop.avgCostUsd.toFixed(4)}` : "[— cost]";
}

type RouteViewProps = {
  route: AgentRoute;
  onViewRuns?: (pathId: string) => void;
  selectedStopId: string | null;
  onSelectStop: (stopId: string | null) => void;
};

export function RouteView({ route, onViewRuns, selectedStopId, onSelectStop }: RouteViewProps) {
  const [metricMode, setMetricMode] = useState<RouteMetricMode>("runs");

  const { stops, chips, skips, endedBranches } = route;
  const width = Math.max(COL_WIDTH, stops.length * COL_WIDTH);
  const centerX = (index: number) => index * COL_WIDTH + COL_WIDTH / 2;
  const selectedStop = stops.find((stop) => stop.id === selectedStopId) ?? null;

  return (
    <article
      className="rounded-xl border"
      style={{ borderColor: "var(--line)", backgroundColor: "var(--card)" }}
      data-test="agent-map-route-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5" style={{ borderColor: "var(--line)" }}>
        <h2 className="text-[15px] font-semibold" style={{ color: "var(--text)" }}>
          How runs flow
        </h2>
        <div
          role="group"
          aria-label="Stop metric"
          className="inline-flex rounded-lg border p-0.5"
          style={{ borderColor: "var(--line)" }}
        >
          {METRIC_OPTIONS.map((option) => {
            const active = option.key === metricMode;
            return (
              <button
                key={option.key}
                type="button"
                aria-pressed={active}
                onClick={() => setMetricMode(option.key)}
                className="rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                style={{
                  backgroundColor: active ? "var(--accent)" : "transparent",
                  color: active ? "#ffffff" : "var(--muted)",
                }}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {stops.length === 0 ? (
        <p className="px-5 py-10 text-center text-[13px]" style={{ color: "var(--muted)" }}>
          No execution path in this window.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto px-5 py-6" data-test="agent-map-route-scroll">
            <div className="relative" style={{ width, height: LINE_Y + ENDED_DROP + 56 }}>
              {/* Main path line */}
              <div
                className="absolute rounded-full"
                style={{
                  left: centerX(0),
                  top: LINE_Y - 1.5,
                  width: Math.max(0, centerX(stops.length - 1) - centerX(0)),
                  height: 3,
                  backgroundColor: "var(--accent)",
                }}
                aria-hidden="true"
              />

              {/* Skip arcs */}
              {skips.map((skip) => {
                const fromIndex = stops.findIndex((stop) => stop.id === skip.fromStopId);
                const toIndex = stops.findIndex((stop) => stop.id === skip.toStopId);
                if (fromIndex === -1 || toIndex === -1) return null;
                const left = centerX(fromIndex);
                const arcWidth = centerX(toIndex) - centerX(fromIndex);
                return (
                  <div key={skip.id} className="absolute" style={{ left, width: arcWidth, top: LINE_Y - SKIP_ARC_HEIGHT }}>
                    <div
                      className="h-[26px] w-full rounded-t-full border-t-2 border-dashed"
                      style={{ borderColor: "var(--line2)" }}
                      aria-hidden="true"
                    />
                    <span
                      className="absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[11px]"
                      style={{ borderColor: "var(--line)", backgroundColor: "var(--card)", color: "var(--muted)" }}
                      role="note"
                    >
                      {skip.label}
                    </span>
                  </div>
                );
              })}

              {/* Continuation chips */}
              {chips.map((chip) => {
                const fromIndex = stops.findIndex((stop) => stop.id === chip.fromStopId);
                const toIndex = stops.findIndex((stop) => stop.id === chip.toStopId);
                if (fromIndex === -1 || toIndex === -1) return null;
                const left = (centerX(fromIndex) + centerX(toIndex)) / 2;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    className="absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    style={{
                      left,
                      top: LINE_Y,
                      borderColor: "var(--line)",
                      backgroundColor: "var(--card)",
                      color: "var(--accent)",
                    }}
                    title={`${formatPct1(chip.pct)} of runs continue`}
                  >
                    {formatPct(chip.pct)}
                  </button>
                );
              })}

              {/* Ended branches */}
              {endedBranches.map((branch) => {
                const index = stops.findIndex((stop) => stop.id === branch.afterStopId);
                if (index === -1) return null;
                const left = centerX(index);
                return (
                  <div key={branch.id} className="absolute -translate-x-1/2" style={{ left, top: LINE_Y }}>
                    <div
                      className="mx-auto w-0 border-l-2 border-dashed"
                      style={{ borderColor: "var(--line2)", height: ENDED_DROP }}
                      aria-hidden="true"
                    />
                    <span
                      className="block whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[11px]"
                      style={{ borderColor: "var(--line)", backgroundColor: "var(--card)", color: "var(--muted)" }}
                      role="note"
                    >
                      Ended · {formatPct(branch.pct)}
                    </span>
                  </div>
                );
              })}

              {/* Stops */}
              {stops.map((stop, index) => (
                <div
                  key={stop.id}
                  className="absolute -translate-x-1/2 text-center"
                  style={{ left: centerX(index), top: LINE_Y - STOP_SIZE / 2, width: COL_WIDTH - 16 }}
                >
                  <button
                    type="button"
                    aria-pressed={selectedStopId === stop.id}
                    aria-label={`${stop.label}, ${stopSubLabel(stop, metricMode)}`}
                    onClick={() => onSelectStop(selectedStopId === stop.id ? null : stop.id)}
                    className="inline-flex w-full flex-col items-center gap-1.5 rounded-lg p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <RouteStopIcon kind={stop.kind} hasFailure={stop.failureCount > 0} selected={selectedStopId === stop.id} />
                    <span className="max-w-[150px] truncate text-[12.5px] font-semibold" style={{ color: "var(--text)" }}>
                      {stop.label}
                    </span>
                    <span className="font-mono text-[11px]" style={{ color: "var(--muted)" }}>
                      {stopSubLabel(stop, metricMode)}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          </div>

          {route.dominantShare < 0.5 ? (
            <p className="px-5 pb-3 text-[12.5px]" style={{ color: "var(--muted)" }} data-test="agent-map-low-coverage-note">
              Runs are spread across many routes.
            </p>
          ) : null}

          {selectedStop ? (
            <div className="border-t px-5 py-3" style={{ borderColor: "var(--line)" }}>
              <p className="text-[12.5px]" style={{ color: "var(--muted)" }}>
                <span className="font-semibold" style={{ color: "var(--text)" }}>
                  {selectedStop.label}
                </span>{" "}
                · {formatCount(selectedStop.calls)} calls · {formatPct(selectedStop.failureRate)} fail ·{" "}
                {selectedStop.avgLatencyMs !== null ? formatMs(selectedStop.avgLatencyMs) : "[— ms]"} avg
              </p>
            </div>
          ) : null}
        </>
      )}

      <OtherRoutesPanel route={route} onViewRuns={onViewRuns} />
    </article>
  );
}
