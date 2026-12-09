"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addRunCasesToDataset, fetchEvalDatasets } from "@/lib/api/evaluation";
import { cn } from "@/lib/utils";
import type { EvalDataset } from "@/types/evaluation";

type AddCasesToDatasetDialogProps = {
  projectId: string;
  /** Runs to copy from; omit `exampleIds` to copy every case of that run. */
  targets: Array<{ runId: string; exampleIds?: string[] }>;
  /** What is being added, e.g. "3 selected cases" or "2 selected runs". */
  summary: string;
  onClose: () => void;
  onAdded: (result: { datasetName: string; count: number }) => void;
};

type DialogState = {
  mode: "existing" | "new";
  datasets: EvalDataset[];
  datasetsLoading: boolean;
  datasetId: string;
  name: string;
  description: string;
  submitting: boolean;
  error: string | null;
};

const INITIAL_STATE: DialogState = {
  mode: "existing",
  datasets: [],
  datasetsLoading: true,
  datasetId: "",
  name: "",
  description: "",
  submitting: false,
  error: null,
};

export function AddCasesToDatasetDialog({
  projectId,
  targets,
  summary,
  onClose,
  onAdded,
}: AddCasesToDatasetDialogProps) {
  const [state, setState] = useState<DialogState>(INITIAL_STATE);

  // Datasets are only needed once the dialog is open, so the fetch lives here
  // instead of in the (always-mounted) run detail views.
  useEffect(() => {
    let cancelled = false;
    fetchEvalDatasets(projectId, undefined, { includeExampleCounts: false })
      .then((datasets) => {
        if (cancelled) return;
        setState((current) => ({
          ...current,
          datasets,
          datasetsLoading: false,
          mode: datasets.length === 0 ? "new" : current.mode,
          datasetId: datasets[0]?.id ?? "",
        }));
      })
      .catch(() => {
        if (cancelled) return;
        setState((current) => ({
          ...current,
          datasetsLoading: false,
          mode: "new",
          error: "Could not load datasets. You can still create a new one.",
        }));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const trimmedName = state.name.trim();
  const canSubmit =
    !state.submitting &&
    !state.datasetsLoading &&
    (state.mode === "existing" ? state.datasetId !== "" : trimmedName !== "");

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;

    setState((current) => ({ ...current, submitting: true, error: null }));
    try {
      // The first call may create the dataset; later runs append to it.
      let datasetId = state.mode === "existing" ? state.datasetId : null;
      let datasetName = "";
      let count = 0;
      for (const target of targets) {
        const result = await addRunCasesToDataset({
          ...target,
          ...(datasetId
            ? { datasetId }
            : {
                newDataset: {
                  projectId,
                  name: trimmedName,
                  description: state.description.trim() || undefined,
                },
              }),
        });
        datasetId = result.dataset.id;
        datasetName = result.dataset.name;
        count += result.count;
      }
      onAdded({ datasetName, count });
    } catch (error) {
      setState((current) => ({
        ...current,
        submitting: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to add cases to dataset.",
      }));
    }
  }

  function handleClose() {
    if (!state.submitting) onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-gray-950/30 px-4 pt-24 pb-8 backdrop-blur-sm"
      onClick={handleClose}
      data-test="add-cases-to-dataset-backdrop"
    >
      <form
        className="flex w-full max-w-lg flex-col rounded-lg border border-gray-200 bg-white shadow-xl"
        onSubmit={handleSubmit}
        onClick={(event) => event.stopPropagation()}
        data-test="add-cases-to-dataset-dialog"
      >
        <div className="flex items-start justify-between gap-3 border-b border-gray-100 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-gray-950">
              Add to dataset
            </h2>
            <p className="mt-1 text-xs text-gray-500">
              {summary} · input, agent output, expected answer and benchmark
              metadata (including database paths) are copied.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            aria-label="Close"
            onClick={handleClose}
            disabled={state.submitting}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {state.error ? (
            <p
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              data-test="add-cases-to-dataset-error"
            >
              {state.error}
            </p>
          ) : null}

          <div className="flex gap-2">
            {(
              [
                ["existing", "Existing dataset"],
                ["new", "New dataset"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                disabled={
                  state.submitting ||
                  (mode === "existing" && state.datasets.length === 0)
                }
                onClick={() => setState((current) => ({ ...current, mode }))}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50",
                  state.mode === mode
                    ? "border-[#1F4B4A] bg-accent-soft text-[#1F4B4A]"
                    : "border-gray-200 text-gray-600 hover:bg-gray-50",
                )}
                data-test={`add-cases-mode-${mode}`}
              >
                {label}
              </button>
            ))}
          </div>

          {state.mode === "existing" ? (
            <div>
              <label className="mb-2 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                Dataset
              </label>
              <select
                value={state.datasetId}
                onChange={(event) =>
                  setState((current) => ({
                    ...current,
                    datasetId: event.target.value,
                  }))
                }
                disabled={state.datasetsLoading || state.submitting}
                className="h-9 w-full rounded-md border border-gray-200 bg-white px-2 text-sm"
                data-test="add-cases-dataset-select"
              >
                {state.datasetsLoading ? (
                  <option>Loading datasets…</option>
                ) : null}
                {state.datasets.map((dataset) => (
                  <option key={dataset.id} value={dataset.id}>
                    {dataset.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className="mb-2 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                  Dataset name
                </label>
                <Input
                  autoFocus
                  value={state.name}
                  onChange={(event) =>
                    setState((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                  placeholder="Failed BIRD cases"
                  className="h-9"
                  disabled={state.submitting}
                  data-test="add-cases-dataset-name"
                />
              </div>
              <div>
                <label className="mb-2 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                  Description
                </label>
                <Input
                  value={state.description}
                  onChange={(event) =>
                    setState((current) => ({
                      ...current,
                      description: event.target.value,
                    }))
                  }
                  placeholder="Optional description"
                  className="h-9"
                  disabled={state.submitting}
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-100 px-5 py-3">
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            disabled={state.submitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!canSubmit}
            data-test="add-cases-submit"
          >
            {state.submitting ? "Adding…" : "Add to dataset"}
          </Button>
        </div>
      </form>
    </div>
  );
}
