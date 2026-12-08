"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { formatCount, formatPct } from "./format";
import type { AgentRoute } from "./types";

type OtherRoutesPanelProps = {
  route: AgentRoute;
  onViewRuns?: (pathId: string) => void;
};

export function OtherRoutesPanel({ route, onViewRuns }: OtherRoutesPanelProps) {
  const [open, setOpen] = useState(false);

  if (route.otherRoutes.length === 0 && route.moreRoutesCount === 0) return null;

  const totalOtherCount = route.otherRoutes.length + route.moreRoutesCount;

  return (
    <div className="border-t" style={{ borderColor: "var(--line)" }}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center justify-between px-5 py-3 text-left text-[12.5px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        style={{ color: "var(--text)" }}
        data-test="agent-map-other-routes-toggle"
      >
        <span>
          {formatPct(route.otherRoutesShare)} of runs take {totalOtherCount} other routes
        </span>
        <ChevronRight
          className="h-4 w-4 transition-transform"
          style={{ transform: open ? "rotate(90deg)" : undefined, color: "var(--muted)" }}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div className="space-y-2 border-t px-5 py-3" style={{ borderColor: "var(--line)" }}>
          {route.otherRoutes.map((path) => (
            <div
              key={path.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
              style={{ borderColor: "var(--line)" }}
            >
              <span className="min-w-0 truncate font-mono text-[12px]" style={{ color: "var(--text)" }}>
                {path.labels.join(" → ")}
              </span>
              <span className="flex items-center gap-2 text-[12px]" style={{ color: "var(--muted)" }}>
                <span className="font-mono font-semibold" style={{ color: "var(--accent)" }}>
                  {formatPct(path.share)}
                </span>
                <span>{formatCount(path.count)} runs</span>
                <button
                  type="button"
                  onClick={() => onViewRuns?.(path.id)}
                  className="rounded-md border px-2 py-1 text-[11.5px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  style={{ borderColor: "var(--line)", color: "var(--text)" }}
                >
                  View runs
                </button>
              </span>
            </div>
          ))}
          {route.moreRoutesCount > 0 ? (
            <p className="px-1 text-[12px]" style={{ color: "var(--muted)" }}>
              {route.moreRoutesCount} more routes
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
