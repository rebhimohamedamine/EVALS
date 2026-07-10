"use client";

import { useEffect, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { retuneAdaptiveMetric } from "@/lib/api/adaptive-metrics";
import { fetchMetricFeedbackSummary } from "@/lib/api/metric-feedback";

type MetricRetuneBannerProps = {
  projectId: string;
  metricName: string;
};

export function MetricRetuneBanner({ projectId, metricName }: MetricRetuneBannerProps) {
  const [readyForRetune, setReadyForRetune] = useState(false);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [retuning, setRetuning] = useState(false);
  const [changelog, setChangelog] = useState<string | null>(null);
  const [draftVersion, setDraftVersion] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingSummary(true);
    void fetchMetricFeedbackSummary({ projectId, metricName })
      .then((summary) => {
        if (!cancelled) setReadyForRetune(summary.readyForRetune);
      })
      .catch(() => {
        if (!cancelled) setReadyForRetune(false);
      })
      .finally(() => {
        if (!cancelled) setLoadingSummary(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, metricName]);

  if (loadingSummary || !readyForRetune) return null;

  async function handleRetune() {
    setRetuning(true);
    setError(null);
    try {
      const result = await retuneAdaptiveMetric({ projectId, metricName });
      if (result.queued) {
        setChangelog("Retune queued — a draft version will appear when the job completes.");
        return;
      }
      setChangelog(result.changelog ?? "Draft version created.");
      setDraftVersion(result.version?.version ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retune failed");
    } finally {
      setRetuning(false);
    }
  }

  return (
    <div className="mt-4 rounded-md border border-violet-200 bg-violet-50/60 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-violet-800">
            Continuous learning
          </p>
          <p className="mt-1 text-xs text-violet-900/80">
            Enough human feedback collected to propose an improved judge prompt.
          </p>
        </div>
        <button
          type="button"
          disabled={retuning || draftVersion !== null}
          className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-700 disabled:opacity-60"
          onClick={() => void handleRetune()}
        >
          {retuning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          Improve metric
        </button>
      </div>

      {changelog ? (
        <p className="mt-2 text-xs text-violet-900">
          {changelog}
          {draftVersion ? ` Draft v${draftVersion} saved — activate it from adaptive metrics.` : null}
        </p>
      ) : null}
      {error ? <p className="mt-2 text-xs text-red-600">{error}</p> : null}
    </div>
  );
}
