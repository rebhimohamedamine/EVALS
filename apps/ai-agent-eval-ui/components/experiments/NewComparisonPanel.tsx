"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Search, X } from "lucide-react";

import {
  branchNameFromRef,
  collectKnownGitRefs,
} from "@/components/experiments/experiment-utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type {
  ExperimentWorkspaceData,
  RepositoryExperimentSummary,
} from "@/types/repository-experiments";

type NewComparisonPanelProps = {
  open: boolean;
  onClose: () => void;
  data: ExperimentWorkspaceData;
  projectId: string;
  onSubmit: (input: {
    experimentId: string;
    before: string;
    after: string;
    metrics: string[];
  }) => Promise<void>;
  submitting?: boolean;
};

function RefPicker({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  const [query, setQuery] = useState(value);
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return options;
    return options.filter((option) => option.toLowerCase().includes(normalized));
  }, [options, query]);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-[13px] font-medium text-gray-900">{label}</p>
      <div className="relative mt-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <Input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            onChange(event.target.value);
          }}
          placeholder="Branch, tag, or commit"
          className="h-10 rounded-lg border-gray-200 bg-gray-50 pl-9 font-mono text-[13px]"
        />
      </div>
      <div className="mt-3 max-h-36 overflow-auto rounded-lg border border-gray-100">
        {filtered.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => {
              setQuery(option);
              onChange(option);
            }}
            className={cn(
              "flex w-full items-center justify-between px-3 py-2 text-left text-[13px] hover:bg-gray-50",
              value === option ? "bg-accent-soft font-medium text-[#1F4B4A]" : "text-gray-700",
            )}
          >
            <span className="font-mono">{option}</span>
            {value === option ? <ChevronDown className="h-4 w-4 rotate-180" /> : null}
          </button>
        ))}
      </div>
      <div className="mt-3 space-y-1">
        <span className="inline-flex rounded-md bg-gray-100 px-2 py-0.5 font-mono text-[12px] text-gray-700">
          {value || "No ref selected"}
        </span>
        <p className="text-[12px] italic text-gray-500">Commit info unavailable until run starts</p>
      </div>
    </div>
  );
}

export function NewComparisonPanel({
  open,
  onClose,
  data,
  onSubmit,
  submitting = false,
}: NewComparisonPanelProps) {
  const experiments = data.experiments;
  const [experimentId, setExperimentId] = useState(experiments[0]?.id ?? "");
  const selectedExperiment = experiments.find((experiment) => experiment.id === experimentId);
  const knownRefs = useMemo(
    () => collectKnownGitRefs(data.runs),
    [data.runs],
  );
  const defaultBefore =
    data.runs[0]?.variants[0]?.gitRef != null
      ? branchNameFromRef(data.runs[0].variants[0].gitRef) ?? "main"
      : "main";
  const defaultAfter =
    data.runs[0]?.variants[1]?.gitRef != null
      ? branchNameFromRef(data.runs[0].variants[1].gitRef) ?? "HEAD"
      : "HEAD";

  const [beforeRef, setBeforeRef] = useState(defaultBefore);
  const [afterRef, setAfterRef] = useState(defaultAfter);
  const [selectedMetrics, setSelectedMetrics] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setExperimentId(experiments[0]?.id ?? "");
    setBeforeRef(defaultBefore);
    setAfterRef(defaultAfter);
  }, [defaultAfter, defaultBefore, experiments, open]);

  useEffect(() => {
    if (!selectedExperiment) return;
    setSelectedMetrics([selectedExperiment.primaryMetric.name]);
  }, [selectedExperiment]);

  if (!open) return null;

  async function handleSubmit() {
    if (!experimentId || !beforeRef.trim() || !afterRef.trim()) return;
    await onSubmit({
      experimentId,
      before: beforeRef.trim(),
      after: afterRef.trim(),
      metrics: selectedMetrics,
    });
  }

  return (
    <div className="fixed inset-0 z-40">
      <button
        type="button"
        aria-label="Close comparison setup"
        className="absolute inset-0 bg-gray-950/20"
        onClick={onClose}
      />
      <aside className="absolute inset-y-0 right-0 flex w-full max-w-2xl flex-col border-l border-gray-200 bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
          <div>
            <h2 className="text-lg font-medium text-gray-950">New git comparison</h2>
            <p className="mt-1 text-[13px] text-gray-500">
              Check out two refs in isolated worktrees and run the same dataset against both.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-6">
          <div className="grid gap-4 md:grid-cols-2">
            <RefPicker label="Base" value={beforeRef} options={knownRefs} onChange={setBeforeRef} />
            <RefPicker
              label="Compare"
              value={afterRef}
              options={knownRefs}
              onChange={setAfterRef}
            />
          </div>

          <label className="block space-y-2">
            <span className="text-[13px] font-medium text-gray-900">Dataset</span>
            <select
              value={experimentId}
              onChange={(event) => setExperimentId(event.target.value)}
              className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-[13px] text-gray-900"
            >
              {experiments.map((experiment: RepositoryExperimentSummary) => (
                <option key={experiment.id} value={experiment.id}>
                  {experiment.datasetName}
                </option>
              ))}
            </select>
            {selectedExperiment ? (
              <p className="text-[12px] text-gray-500">
                Experiment: {selectedExperiment.name}
              </p>
            ) : null}
          </label>

          <fieldset className="space-y-3">
            <legend className="text-[13px] font-medium text-gray-900">Metrics to track</legend>
            {selectedExperiment ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {[selectedExperiment.primaryMetric.name, "latencyMs", "totalTokens", "correctness"].map(
                  (metric) => {
                    const checked = selectedMetrics.includes(metric);
                    return (
                      <label
                        key={metric}
                        className="flex cursor-pointer items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-[13px] text-gray-700 hover:bg-gray-50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setSelectedMetrics((current) =>
                              checked
                                ? current.filter((item) => item !== metric)
                                : [...current, metric],
                            );
                          }}
                          className="accent-[#1F4B4A]"
                        />
                        {metric}
                      </label>
                    );
                  },
                )}
              </div>
            ) : (
              <p className="text-[13px] text-gray-500">Select an experiment to choose metrics.</p>
            )}
          </fieldset>
        </div>

        <footer className="flex items-center justify-end gap-3 border-t border-gray-200 px-6 py-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="button"
            className="bg-[#1F4B4A] text-white hover:bg-[#193F3E]"
            disabled={submitting || !experimentId || !beforeRef.trim() || !afterRef.trim()}
            onClick={() => void handleSubmit()}
          >
            {submitting ? "Starting…" : "Run comparison"}
          </Button>
        </footer>
      </aside>
    </div>
  );
}
