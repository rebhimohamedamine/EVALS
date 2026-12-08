import { AlertTriangle, RotateCcw } from "lucide-react";

export function AgentMapLoadingSkeleton() {
  return (
    <div className="animate-pulse space-y-4" data-test="agent-map-loading">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border sm:grid-cols-4" style={{ borderColor: "var(--line)" }}>
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="space-y-2 p-4" style={{ backgroundColor: "var(--card)" }}>
            <div className="h-2.5 w-16 rounded" style={{ backgroundColor: "var(--line)" }} />
            <div className="h-6 w-20 rounded" style={{ backgroundColor: "var(--line)" }} />
            <div className="h-2.5 w-24 rounded" style={{ backgroundColor: "var(--line)" }} />
          </div>
        ))}
      </div>
      <div className="h-64 rounded-xl border" style={{ borderColor: "var(--line)", backgroundColor: "var(--card)" }} />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-48 rounded-xl border" style={{ borderColor: "var(--line)", backgroundColor: "var(--card)" }} />
        <div className="h-48 rounded-xl border" style={{ borderColor: "var(--line)", backgroundColor: "var(--card)" }} />
      </div>
    </div>
  );
}

export function AgentMapEmptyState({ onReset }: { onReset?: () => void }) {
  return (
    <div
      className="flex flex-col items-center gap-3 rounded-xl border px-6 py-14 text-center"
      style={{ borderColor: "var(--line)", backgroundColor: "var(--card)" }}
      data-test="agent-map-empty"
    >
      <p className="text-[14px] font-semibold" style={{ color: "var(--text)" }}>
        No runs in this range
      </p>
      <p className="max-w-sm text-[12.5px]" style={{ color: "var(--muted)" }}>
        Try widening the date range or clearing filters.
      </p>
      {onReset ? (
        <button
          type="button"
          onClick={onReset}
          className="rounded-lg border px-3 py-1.5 text-[12.5px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: "var(--line)", color: "var(--text)" }}
        >
          Reset filters
        </button>
      ) : null}
    </div>
  );
}

export function AgentMapErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      className="flex flex-col items-center gap-3 rounded-xl border px-6 py-14 text-center"
      style={{ borderColor: "var(--line)", backgroundColor: "var(--redsoft)" }}
      data-test="agent-map-error"
    >
      <AlertTriangle className="h-5 w-5" style={{ color: "var(--red)" }} aria-hidden="true" />
      <p className="text-[14px] font-semibold" style={{ color: "var(--text)" }}>
        Couldn&apos;t load the agent map
      </p>
      <p className="max-w-sm text-[12.5px]" style={{ color: "var(--muted)" }}>
        {message}
      </p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          style={{ borderColor: "var(--line)", color: "var(--text)" }}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Retry
        </button>
      ) : null}
    </div>
  );
}
