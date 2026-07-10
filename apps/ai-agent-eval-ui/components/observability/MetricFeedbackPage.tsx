"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  ChevronDown,
  Loader2,
  MessageSquarePlus,
  X,
} from "lucide-react";
import {
  submitMetricFeedback,
  type MetricFeedbackVerdict,
} from "@/lib/api/metric-feedback";
import type { MetricFeedbackPageState } from "./metric-results";

function renderDetail(value: unknown) {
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
      <div className="space-y-3">
        {Object.entries(value as Record<string, unknown>).map(([key, entry]) => (
          <div key={key}>
            <p className="font-medium text-gray-900">
              {key.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())}
            </p>
            <div className="mt-1 text-gray-700">{renderDetail(entry)}</div>
          </div>
        ))}
      </div>
    );
  }

  const text = String(value);
  const numberedItems = splitNumberedText(text);
  if (numberedItems.length > 1) {
    return (
      <ol className="list-decimal space-y-2 pl-5">
        {numberedItems.map((item, index) => (
          <li key={index} className="whitespace-pre-wrap">
            {item}
          </li>
        ))}
      </ol>
    );
  }

  return <p className="whitespace-pre-wrap">{text}</p>;
}

function splitNumberedText(text: string) {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const matches = trimmed.match(/\b(?:step\s*)?\d+[\).:]\s+[\s\S]*?(?=\s+\b(?:step\s*)?\d+[\).:]\s+|$)/gi);
  if (!matches || matches.length <= 1) return [trimmed];

  return matches.map((entry) => entry.replace(/^\d+[\).:]\s*/, "").trim());
}

function suggestedValues(display: string, score?: number) {
  const normalized = display.trim().toLowerCase();
  if (normalized === "true" || normalized === "false") {
    return [
      { label: "true", value: "1" },
      { label: "false", value: "0" },
    ];
  }

  if (typeof score === "number") {
    return [
      { label: "1.00", value: "1" },
      { label: "0.75", value: "0.75" },
      { label: "0.50", value: "0.5" },
      { label: "0.25", value: "0.25" },
      { label: "0.00", value: "0" },
    ];
  }

  return [
    { label: display, value: "" },
    { label: "Correct", value: "1" },
    { label: "Incorrect", value: "0" },
  ];
}

function verdictForCorrection(currentScore: number | null | undefined, correctedValue: string): MetricFeedbackVerdict {
  if (!correctedValue.trim()) return "agree";
  const parsed = Number(correctedValue);
  if (!Number.isFinite(parsed) || typeof currentScore !== "number") return "disagree";
  return Math.abs(parsed - currentScore) < 0.0001 ? "agree" : "disagree";
}

export function MetricFeedbackPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [state, setState] = useState<MetricFeedbackPageState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [correctedValue, setCorrectedValue] = useState("");
  const [rationale, setRationale] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const key = searchParams.get("state");
    if (!key) {
      setLoadError("Feedback context is missing. Open this page from a metric result.");
      return;
    }

    const raw = window.sessionStorage.getItem(key);
    if (!raw) {
      setLoadError("Feedback context expired. Open this page from the metric result again.");
      return;
    }

    try {
      setState(JSON.parse(raw) as MetricFeedbackPageState);
    } catch {
      setLoadError("Feedback context could not be read.");
    }
  }, [searchParams]);

  const options = useMemo(() => {
    if (!state) return [];
    return suggestedValues(String(state.value.display), state.value.score);
  }, [state]);

  if (loadError) {
    return (
      <main className="flex min-h-[calc(100vh-80px)] items-center justify-center bg-white p-8">
        <div className="max-w-md text-center">
          <h1 className="text-xl font-semibold text-gray-950">Feedback unavailable</h1>
          <p className="mt-2 text-sm text-gray-600">{loadError}</p>
          <button
            type="button"
            className="mt-5 inline-flex h-10 items-center justify-center rounded-md bg-gray-900 px-4 text-sm font-medium text-white hover:bg-gray-700"
            onClick={() => router.back()}
          >
            Go back
          </button>
        </div>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="flex min-h-[calc(100vh-80px)] items-center justify-center bg-white">
        <Loader2 className="h-5 w-5 animate-spin text-gray-500" />
      </main>
    );
  }

  const generatedReasoning =
    state.value.details?.rationale ??
    state.value.details?.reasoning ??
    state.value.detail ??
    "No generated reasoning was provided for this metric result.";
  const inputEvidence =
    state.subjectInput ??
    state.value.details?.input ??
    state.value.details?.inputs ??
    state.value.details?.request ??
    null;
  const outputEvidence =
    state.subjectOutput ??
    state.value.details?.output ??
    state.value.details?.outputs ??
    state.value.details?.response ??
    null;
  const currentScore =
    typeof state.value.score === "number" ? state.value.score : state.context.automatedScore;
  const parsedCorrection = correctedValue.trim() ? Number(correctedValue) : null;
  const verdict = verdictForCorrection(currentScore, correctedValue);

  async function submit() {
    if (!state) return;
    if (verdict === "disagree" && !rationale.trim()) {
      setSubmitError("Please provide a rationale for the corrected value.");
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      await submitMetricFeedback({
        ...state.context,
        verdict,
        qualitativeFeedback: rationale.trim() || null,
        suggestedScore:
          parsedCorrection !== null && Number.isFinite(parsedCorrection)
            ? Math.max(0, Math.min(1, parsedCorrection))
            : null,
      });
      setSubmitted(true);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Failed to submit feedback.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-[calc(100vh-80px)] bg-white text-gray-950">
      <header className="flex h-20 items-center justify-between border-b border-gray-200 px-8">
        <div>
          <h1 className="text-xl font-semibold">Autotune feedback</h1>
          <p className="mt-1 text-sm text-gray-500">
            {state.value.metricLabel ?? state.context.metricName}
          </p>
        </div>
        <button
          type="button"
          className="rounded-md p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-950"
          onClick={() => router.back()}
          aria-label="Close feedback"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      <div className="grid min-h-[calc(100vh-160px)] lg:grid-cols-[minmax(0,1fr)_380px]">
        <section className="overflow-y-auto px-8 py-2">
          <details className="border-b border-gray-200 py-5">
            <summary className="flex cursor-pointer list-none items-center gap-3 text-base font-medium">
              <ChevronDown className="h-4 w-4" />
              Input
            </summary>
            <div className="mt-4 max-w-4xl text-[15px] leading-7 text-gray-900">
              {inputEvidence ? renderDetail(inputEvidence) : (
                <p className="text-sm text-gray-500">Input evidence is not included in this metric result.</p>
              )}
            </div>
          </details>
          <details className="border-b border-gray-200 py-5">
            <summary className="flex cursor-pointer list-none items-center gap-3 text-base font-medium">
              <ChevronDown className="h-4 w-4" />
              Output
            </summary>
            <div className="mt-4 max-w-4xl text-[15px] leading-7 text-gray-900">
              {outputEvidence ? renderDetail(outputEvidence) : (
                <p className="text-sm text-gray-500">Output evidence is not included in this metric result.</p>
              )}
            </div>
          </details>
          <details className="border-b border-gray-200 py-5" open>
            <summary className="flex cursor-pointer list-none items-center gap-3 text-base font-medium">
              <ChevronDown className="h-4 w-4" />
              Generated reasoning
            </summary>
            <div className="mt-6 max-w-4xl text-[15px] leading-7 text-gray-900">
              {renderDetail(generatedReasoning)}
            </div>
          </details>
        </section>

        <aside className="border-t border-gray-200 bg-gray-50 px-8 py-8 lg:border-l lg:border-t-0">
          <h2 className="text-lg font-semibold">Your feedback</h2>

          <label className="mt-7 block">
            <span className="text-sm font-medium text-gray-900">
              Corrected value <span className="text-red-600">*</span>
            </span>
            <select
              value={correctedValue}
              onChange={(event) => setCorrectedValue(event.target.value)}
              className="mt-3 h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-violet-200"
            >
              <option value="">Select value</option>
              {options.map((option) => (
                <option key={`${option.label}-${option.value}`} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="mt-6 block">
            <span className="text-sm font-medium text-gray-900">Rationale</span>
            <textarea
              value={rationale}
              onChange={(event) => setRationale(event.target.value)}
              rows={6}
              className="mt-3 w-full resize-none rounded-md border border-gray-300 bg-white px-3 py-3 text-sm text-gray-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-violet-200"
              placeholder="Please provide a rationale for the corrected value. (Recommended)"
            />
          </label>

          <p className="mt-3 text-sm italic leading-5 text-gray-500">
            Example: the judge missed evidence from the trace or applied the rubric too harshly.
          </p>

          {submitError ? <p className="mt-4 text-sm text-red-600">{submitError}</p> : null}
          {submitted ? (
            <p className="mt-4 flex items-center gap-2 text-sm font-medium text-emerald-700">
              <Check className="h-4 w-4" />
              Feedback recorded.
            </p>
          ) : null}

          <button
            type="button"
            disabled={submitting || submitted || !correctedValue}
            className="mt-6 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
            onClick={() => void submit()}
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquarePlus className="h-4 w-4" />}
            Submit feedback
          </button>
        </aside>
      </div>
    </main>
  );
}
