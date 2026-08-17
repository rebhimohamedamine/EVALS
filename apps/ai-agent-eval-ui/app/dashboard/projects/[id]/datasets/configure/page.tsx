"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronDown, Database, Save } from "lucide-react";

import { Button } from "@/components/ui/button";
import { addExamplesToDataset } from "@/lib/api/evaluation";
import type { EvalDataset } from "@/types/evaluation";
import type { ObservabilityTrace } from "@/types/observability";

type SourceField =
  | "input"
  | "output"
  | "context"
  | "traceId"
  | "sessionId"
  | "model"
  | "status"
  | "createdAt"
  | "durationMs"
  | "totalTokens"
  | "toolCalls"
  | "traceJson"
  | "none";

type StoredTrace = ObservabilityTrace & { resolvedSessionId: string };

type MappingPayload = {
  dataset: EvalDataset;
  selectedView: "sessions" | "traces" | "spans";
  traces: StoredTrace[];
};

const SOURCE_OPTIONS: Array<{ value: SourceField; label: string }> = [
  { value: "input", label: "Trace input" },
  { value: "output", label: "Trace output" },
  { value: "context", label: "Input context" },
  { value: "traceId", label: "Trace ID" },
  { value: "sessionId", label: "Session ID" },
  { value: "model", label: "Model" },
  { value: "status", label: "Status" },
  { value: "createdAt", label: "Created at" },
  { value: "durationMs", label: "Duration" },
  { value: "totalTokens", label: "Total tokens" },
  { value: "toolCalls", label: "Tool calls" },
  { value: "traceJson", label: "Full trace JSON" },
  { value: "none", label: "Leave empty" },
];

const METADATA_OPTIONS = SOURCE_OPTIONS.filter((option) => option.value !== "none");

function readSource(trace: StoredTrace, source: SourceField) {
  switch (source) {
    case "input":
      return trace.input.prompt;
    case "output":
      return trace.output;
    case "context":
      return trace.input.context;
    case "traceId":
      return trace.traceId;
    case "sessionId":
      return trace.resolvedSessionId;
    case "model":
      return trace.model;
    case "status":
      return trace.status;
    case "createdAt":
      return trace.createdAt;
    case "durationMs":
      return trace.durationMs.toString();
    case "totalTokens":
      return trace.totalTokens.toString();
    case "toolCalls":
      return trace.toolCalls.join(", ");
    case "traceJson":
      return JSON.stringify(trace);
    default:
      return "";
  }
}

function SourceSelect({
  value,
  onChange,
  allowEmpty = true,
}: {
  value: SourceField;
  onChange: (value: SourceField) => void;
  allowEmpty?: boolean;
}) {
  const options = allowEmpty
    ? SOURCE_OPTIONS
    : SOURCE_OPTIONS.filter((option) => option.value !== "none");

  return (
    <label className="relative block">
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as SourceField)}
        className="h-10 w-full appearance-none rounded-lg border border-gray-200 bg-white px-3 pr-9 text-sm font-medium text-gray-800"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-gray-400" />
    </label>
  );
}

export default function ConfigureDatasetColumnsPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const sourceKey = searchParams.get("source") ?? "";
  const [payload, setPayload] = useState<MappingPayload | null>(null);
  const [inputSource, setInputSource] = useState<SourceField>("input");
  const [outputSource, setOutputSource] = useState<SourceField>("output");
  const [groundTruthSource, setGroundTruthSource] = useState<SourceField>("output");
  const [metadataSources, setMetadataSources] = useState<Set<SourceField>>(
    new Set(["traceId", "sessionId", "model", "status"]),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sourceKey) {
      setError("The selected logs are no longer available.");
      return;
    }

    const stored = sessionStorage.getItem(sourceKey);
    if (!stored) {
      setError("The selected logs are no longer available. Return to Logs and select them again.");
      return;
    }

    try {
      setPayload(JSON.parse(stored) as MappingPayload);
    } catch {
      setError("The selected log data could not be read.");
    }
  }, [sourceKey]);

  const previewTrace = payload?.traces[0] ?? null;
  const preview = useMemo(
    () => ({
      input: previewTrace ? readSource(previewTrace, inputSource) : "",
      output: previewTrace ? readSource(previewTrace, outputSource) : "",
      groundTruth: previewTrace ? readSource(previewTrace, groundTruthSource) : "",
    }),
    [groundTruthSource, inputSource, outputSource, previewTrace],
  );

  function toggleMetadata(source: SourceField) {
    setMetadataSources((current) => {
      const next = new Set(current);
      if (next.has(source)) next.delete(source);
      else next.add(source);
      return next;
    });
  }

  async function saveMapping() {
    if (!payload || payload.traces.length === 0) return;
    setSaving(true);
    setError(null);

    try {
      await addExamplesToDataset(
        payload.dataset.id,
        payload.traces.map((trace) => ({
          input: readSource(trace, inputSource) || "No input recorded",
          output: readSource(trace, outputSource) || undefined,
          goldenOutput:
            readSource(trace, groundTruthSource) || "No ground truth recorded",
          metadata: Object.fromEntries(
            Array.from(metadataSources).map((source) => [source, readSource(trace, source)]),
          ),
        })),
      );
      sessionStorage.removeItem(sourceKey);
      router.push(`/dashboard/projects/${params.id}/datasets/single-turn/${payload.dataset.id}`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save dataset examples.");
    } finally {
      setSaving(false);
    }
  }

  if (!payload) {
    return (
      <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        {error ? <p className="text-sm text-gray-700">{error}</p> : null}
        {error ? (
          <Button type="button" variant="outline" className="mt-4" onClick={() => router.back()}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to logs
          </Button>
        ) : null}
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            className="mb-2 inline-flex items-center text-sm font-medium text-gray-500 hover:text-gray-900"
            onClick={() => router.back()}
          >
            <ArrowLeft className="mr-1.5 h-4 w-4" />
            Back to logs
          </button>
          <h1 className="text-2xl font-bold text-gray-950">Configure dataset columns</h1>
          <p className="mt-1 text-sm text-gray-500">
            Map {payload.traces.length} selected trace{payload.traces.length === 1 ? "" : "s"} into{" "}
            <span className="font-semibold text-gray-700">{payload.dataset.name}</span>.
          </p>
        </div>
        <Button type="button" disabled={saving} onClick={() => void saveMapping()}>
          <Save className="mr-2 h-4 w-4" />
          {saving ? "Saving..." : "Save to dataset"}
        </Button>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="grid grid-cols-[minmax(260px,0.8fr)_minmax(320px,1.2fr)] border-b border-gray-200 bg-gray-50">
          <div className="px-5 py-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Dataset structure
          </div>
          <div className="border-l border-gray-200 px-5 py-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Selected log column
          </div>
        </div>

        <div className="grid grid-cols-[minmax(260px,0.8fr)_minmax(320px,1.2fr)]">
          <div className="space-y-1 border-b border-gray-200 px-5 py-5">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-gray-400" />
              <p className="font-semibold text-gray-900">Input</p>
            </div>
            <p className="text-xs text-gray-500">Required prompt or request sent to the agent.</p>
          </div>
          <div className="border-b border-l border-gray-200 px-5 py-5">
            <SourceSelect value={inputSource} onChange={setInputSource} allowEmpty={false} />
            <p className="mt-2 truncate text-xs text-gray-400">Preview: {preview.input || "Empty"}</p>
          </div>

          <div className="space-y-1 border-b border-gray-200 px-5 py-5">
            <p className="font-semibold text-gray-900">Output</p>
            <p className="text-xs text-gray-500">Recorded agent response for this example.</p>
          </div>
          <div className="border-b border-l border-gray-200 px-5 py-5">
            <SourceSelect value={outputSource} onChange={setOutputSource} />
            <p className="mt-2 truncate text-xs text-gray-400">Preview: {preview.output || "Empty"}</p>
          </div>

          <div className="space-y-1 border-b border-gray-200 px-5 py-5">
            <p className="font-semibold text-gray-900">Ground truth</p>
            <p className="text-xs text-gray-500">Expected answer used when evaluating the example.</p>
          </div>
          <div className="border-b border-l border-gray-200 px-5 py-5">
            <SourceSelect
              value={groundTruthSource}
              onChange={setGroundTruthSource}
              allowEmpty={false}
            />
            <p className="mt-2 truncate text-xs text-gray-400">
              Preview: {preview.groundTruth || "Empty"}
            </p>
          </div>

          <div className="space-y-1 px-5 py-5">
            <p className="font-semibold text-gray-900">Metadata</p>
            <p className="text-xs text-gray-500">Choose any number of fields to preserve as metadata.</p>
          </div>
          <div className="border-l border-gray-200 px-5 py-5">
            <div className="max-h-52 space-y-1 overflow-y-auto rounded-lg border border-gray-200 p-2">
              {METADATA_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm text-gray-700 hover:bg-gray-50"
                >
                  <input
                    type="checkbox"
                    checked={metadataSources.has(option.value)}
                    onChange={() => toggleMetadata(option.value)}
                    className="h-4 w-4 rounded border-gray-300 accent-gray-900"
                  />
                  {option.label}
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-gray-400">{metadataSources.size} metadata fields selected</p>
          </div>
        </div>
      </section>
    </div>
  );
}
