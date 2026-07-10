"use client";

import { useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import {
  fetchMetricRecalculations,
  recalculateAdaptiveMetric,
  type MetricRecalculationRun,
} from "@/lib/api/adaptive-metrics";

type MetricRecalculationPanelProps = {
  projectId: string;
  metricName: string;
};

export function MetricRecalculationPanel({
  projectId,
  metricName,
}: MetricRecalculationPanelProps) {
  const [runs, setRuns] = useState<MetricRecalculationRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [recalculating, setRecalculating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchMetricRecalculations({ projectId, metricName })
      .then((nextRuns) => {
        if (!cancelled) setRuns(nextRuns);
      })
      .catch(() => {
        if (!cancelled) setRuns([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, metricName]);

  const latest = runs[0];

  async function handleRecalculate() {
    setRecalculating(true);
    setError(null);
    try {
      const result = await recalculateAdaptiveMetric({ projectId, metricName });
      if (result.queued) {
        setError("Recalculation queued — refresh shortly to see results.");
        return;
      }
      if (result.run) {
        setRuns((current) => [result.run!, ...current]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Recalculation failed");
    } finally {
      setRecalculating(false);
    }
  }

  return (
    <div className="mt-3 rounded-md border border-gray-200 bg-white p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
            Version comparison
          </p>
          <p className="mt-1 text-xs text-gray-600">
            Re-score feedback rows with the active metric prompt.
          </p>
        </div>
        <button
          type="button"
          disabled={recalculating}
          className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60"
          onClick={() => void handleRecalculate()}
        >
          {recalculating ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          Recalculate
        </button>
      </div>

      {loading ? (
        <p className="mt-2 text-xs text-gray-500">Loading recalculation history…</p>
      ) : null}

      {latest ? (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-gray-700">
            Latest run: {latest.status} — {latest.completedEntities}/{latest.totalEntities}{" "}
            entities rescored.
          </p>
          {latest.comparisons.slice(0, 5).map((row) => (
            <div
              key={`${row.entityLevel}:${row.entityId}`}
              className="rounded border border-gray-100 px-2 py-1.5 text-xs text-gray-700"
            >
              {row.error ? (
                <span className="text-red-600">{row.error}</span>
              ) : (
                <>
                  {row.entityLevel} {row.entityId}:{" "}
                  {row.previousScore !== null && row.previousScore !== undefined
                    ? `${(row.previousScore * 100).toFixed(0)}%`
                    : "—"}
                  {" → "}
                  {row.newScore !== null && row.newScore !== undefined
                    ? `${(row.newScore * 100).toFixed(0)}%`
                    : "—"}
                  {row.delta !== null && row.delta !== undefined ? (
                    <span className="text-gray-500">
                      {" "}
                      ({row.delta >= 0 ? "+" : ""}
                      {(row.delta * 100).toFixed(1)} pts)
                    </span>
                  ) : null}
                </>
              )}
            </div>
          ))}
        </div>
      ) : !loading ? (
        <p className="mt-2 text-xs text-gray-500">No recalculation runs yet.</p>
      ) : null}

      {error ? <p className="mt-2 text-xs text-red-600">{error}</p> : null}
    </div>
  );
}
