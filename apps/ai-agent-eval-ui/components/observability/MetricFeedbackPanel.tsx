"use client";

import { useState } from "react";
import { Check, Loader2, ThumbsDown, ThumbsUp } from "lucide-react";
import {
  submitMetricFeedback,
  type MetricFeedbackVerdict,
} from "@/lib/api/metric-feedback";
import type { MetricFeedbackContext } from "./metric-results";

export type { MetricFeedbackContext };

type MetricFeedbackPanelProps = {
  context: MetricFeedbackContext;
};

export function MetricFeedbackPanel({ context }: MetricFeedbackPanelProps) {
  const [verdict, setVerdict] = useState<MetricFeedbackVerdict | null>(null);
  const [qualitativeFeedback, setQualitativeFeedback] = useState("");
  const [suggestedScore, setSuggestedScore] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(selectedVerdict: MetricFeedbackVerdict) {
    if (selectedVerdict === "disagree" && !qualitativeFeedback.trim()) {
      setError("Please explain why you disagree with this score.");
      setVerdict("disagree");
      return;
    }

    setSubmitting(true);
    setError(null);
    setVerdict(selectedVerdict);

    try {
      const parsedScore = suggestedScore.trim()
        ? Number.parseFloat(suggestedScore)
        : null;

      await submitMetricFeedback({
        ...context,
        verdict: selectedVerdict,
        qualitativeFeedback:
          selectedVerdict === "disagree" ? qualitativeFeedback.trim() : null,
        suggestedScore:
          parsedScore !== null && Number.isFinite(parsedScore)
            ? Math.max(0, Math.min(1, parsedScore))
            : null,
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit feedback");
      setSubmitted(false);
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <div className="flex items-center gap-2 text-xs text-emerald-700">
        <Check className="h-3.5 w-3.5" />
        Feedback recorded — thank you.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
          Human feedback
        </p>
        <p className="mt-1 text-xs text-gray-600">
          Does this automated score match your judgment?
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={submitting}
          className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition ${
            verdict === "agree"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800"
              : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
          }`}
          onClick={() => void handleSubmit("agree")}
        >
          {submitting && verdict === "agree" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ThumbsUp className="h-3.5 w-3.5" />
          )}
          Agree
        </button>
        <button
          type="button"
          disabled={submitting}
          className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition ${
            verdict === "disagree"
              ? "border-red-300 bg-red-50 text-red-800"
              : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
          }`}
          onClick={() => setVerdict("disagree")}
        >
          <ThumbsDown className="h-3.5 w-3.5" />
          Disagree
        </button>
      </div>

      {verdict === "disagree" ? (
        <div className="space-y-2">
          <label className="block text-xs font-medium text-gray-700">
            Why is this score wrong?
          </label>
          <textarea
            value={qualitativeFeedback}
            onChange={(event) => setQualitativeFeedback(event.target.value)}
            rows={3}
            className="w-full rounded-md border border-gray-200 px-3 py-2 text-sm text-gray-900 focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-100"
            placeholder="Explain what the judge missed or got wrong..."
          />
          <label className="block text-xs font-medium text-gray-700">
            Suggested score (0–1, optional)
          </label>
          <input
            type="number"
            min={0}
            max={1}
            step={0.01}
            value={suggestedScore}
            onChange={(event) => setSuggestedScore(event.target.value)}
            className="w-32 rounded-md border border-gray-200 px-3 py-1.5 text-sm text-gray-900 focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-100"
            placeholder="0.85"
          />
          <button
            type="button"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-700 disabled:opacity-60"
            onClick={() => void handleSubmit("disagree")}
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : null}
            Submit feedback
          </button>
        </div>
      ) : null}

      {error ? <p className="text-xs text-red-600">{error}</p> : null}
    </div>
  );
}
