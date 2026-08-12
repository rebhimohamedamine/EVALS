"use client";

import { useState } from "react";
import { AlertCircle, Sparkles } from "lucide-react";

import { fetchPromptOptimizationReport } from "@/lib/api/prompt-optimizations";
import type {
  PromptJson,
  PromptOptimizationReport,
  PromptOptimizationsWorkspaceData,
} from "@/types/prompt-optimizations";

function promptText(prompt: PromptJson | undefined): string {
  if (!prompt) return "";
  if ("textTemplate" in prompt) return prompt.textTemplate;
  return prompt.messagesTemplate.map((message) => `${message.role}: ${message.content}`).join("\n");
}

function formatScore(score: number | null | undefined): string {
  return score === null || score === undefined ? "—" : score.toFixed(3);
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString();
}

export function PromptOptimizationsWorkspace({
  data: initialData,
}: {
  data: PromptOptimizationsWorkspaceData;
}) {
  const [reports] = useState(initialData.reports);
  const [selected, setSelected] = useState<PromptOptimizationReport | null>(initialData.selected);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSelectReport(id: string) {
    if (!id || id === selected?.id) return;
    setLoading(true);
    setLoadError(null);
    try {
      const report = await fetchPromptOptimizationReport(id);
      setSelected(report);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Unable to load this optimization report.",
      );
    } finally {
      setLoading(false);
    }
  }

  if (initialData.error) {
    return (
      <section className="border-y border-red-200 bg-red-50 px-6 py-8">
        <div className="flex gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          <div>
            <h1 className="font-semibold text-red-900">Prompt optimizations could not be loaded</h1>
            <p className="mt-1 text-sm leading-6 text-red-700">{initialData.error}</p>
          </div>
        </div>
      </section>
    );
  }

  const delta =
    selected && selected.baselineScore !== null && selected.bestScore !== null
      ? selected.bestScore - selected.baselineScore
      : null;
  const basePrompt = selected?.prompts["candidate-0"];
  const bestPrompt = selected?.prompts[selected.bestId];
  const bestScores = selected ? (selected.scores[selected.bestId] ?? []) : [];

  return (
    <div className="min-h-[calc(100vh-5rem)] w-full min-w-0 bg-white">
      <header className="border-b border-gray-200 px-5 py-5">
        <h1 className="text-xl font-semibold text-gray-900">Prompts</h1>
        <p className="mt-1 text-[13px] text-gray-500">
          Results from `PromptOptimizer` runs (GEPA / MIPROv2) recorded via `EvalClient.recordPromptOptimization`,
          across all projects.
        </p>
      </header>

      {reports.length === 0 ? (
        <div className="px-5 py-16 text-center">
          <Sparkles className="mx-auto h-7 w-7 text-gray-400" />
          <p className="mt-3 font-medium text-gray-900">No prompt optimization reports yet</p>
          <p className="mx-auto mt-1 max-w-md text-[13px] text-gray-500">
            Run a script using `PromptOptimizer` and call `client.recordPromptOptimization(report)`
            afterward — it will show up here.
          </p>
        </div>
      ) : (
        <>
          <section className="flex flex-col gap-4 border-b border-gray-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#534AB7]" />
              <p className="text-[13px] font-medium text-gray-900">Optimization runs</p>
            </div>
            <label className="flex items-center gap-3 text-[13px] text-gray-600">
              Run
              <select
                value={selected?.id ?? ""}
                onChange={(event) => handleSelectReport(event.target.value)}
                className="h-10 min-w-80 rounded-md border border-gray-200 bg-white px-3 text-[13px] text-gray-900 outline-none focus:border-[#534AB7]"
              >
                {reports.map((report) => (
                  <option key={report.id} value={report.id}>
                    {report.projectId} · {report.label} · {report.algorithm} ·{" "}
                    {formatDate(report.createdAt)}
                  </option>
                ))}
              </select>
            </label>
          </section>

          {loadError ? (
            <div className="mx-5 mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {loadError}
            </div>
          ) : null}

          {loading || !selected ? (
            <div className="px-5 py-16 text-center text-sm text-gray-500">Loading…</div>
          ) : (
            <div className="space-y-6 px-5 py-6">
              <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                {[
                  { label: "Project", value: selected.projectId },
                  { label: "Algorithm", value: selected.algorithm },
                  { label: "Goldens", value: String(selected.goldenCount) },
                  { label: "Baseline score", value: formatScore(selected.baselineScore) },
                  { label: "Best score", value: formatScore(selected.bestScore) },
                  {
                    label: "Delta",
                    value: delta === null ? "—" : `${delta >= 0 ? "+" : ""}${delta.toFixed(3)}`,
                  },
                  { label: "Accepted iterations", value: String(selected.acceptedIterations.length) },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm"
                  >
                    <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500">
                      {stat.label}
                    </p>
                    <p className="mt-1 text-base font-semibold text-gray-950">{stat.value}</p>
                  </div>
                ))}
              </section>

              <section className="grid gap-3 lg:grid-cols-2">
                <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                  <p className="text-[13px] font-medium text-gray-900">
                    Base prompt <span className="font-normal text-gray-400">(candidate-0)</span>
                  </p>
                  <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-gray-50 p-3 text-[12px] leading-5 text-gray-800">
                    {promptText(basePrompt)}
                  </pre>
                </div>
                <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                  <p className="text-[13px] font-medium text-gray-900">
                    Best prompt <span className="font-normal text-gray-400">({selected.bestId})</span>
                  </p>
                  <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-gray-50 p-3 text-[12px] leading-5 text-gray-800">
                    {promptText(bestPrompt)}
                  </pre>
                </div>
              </section>

              <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
                <div className="border-b border-gray-200 px-4 py-3">
                  <p className="text-[13px] font-medium text-gray-900">Accepted iterations</p>
                  <p className="text-[12px] text-gray-500">
                    Mutations that beat the best score at the time — rejected/tied attempts aren&apos;t
                    persisted individually.
                  </p>
                </div>
                {selected.acceptedIterations.length === 0 ? (
                  <p className="px-4 py-6 text-center text-[13px] text-gray-500">
                    No mutation beat the baseline — the original prompt stayed the winner.
                  </p>
                ) : (
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-gray-100 text-[11px] uppercase tracking-wide text-gray-500">
                        <th className="px-4 py-2 font-medium">Iteration</th>
                        <th className="px-4 py-2 font-medium">Before → After</th>
                        <th className="px-4 py-2 font-medium">Before score</th>
                        <th className="px-4 py-2 font-medium">After score</th>
                        <th className="px-4 py-2 font-medium">Delta</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selected.acceptedIterations.map((iteration) => (
                        <tr key={iteration.iteration} className="border-b border-gray-50 last:border-0">
                          <td className="px-4 py-2 text-gray-900">{iteration.iteration}</td>
                          <td className="px-4 py-2 text-gray-700">
                            {iteration.beforeId} → {iteration.afterId}
                          </td>
                          <td className="px-4 py-2 text-gray-700">{iteration.beforeScore.toFixed(3)}</td>
                          <td className="px-4 py-2 text-gray-700">{iteration.afterScore.toFixed(3)}</td>
                          <td className="px-4 py-2 font-medium text-emerald-700">
                            +{iteration.delta.toFixed(3)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>

              <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
                <div className="border-b border-gray-200 px-4 py-3">
                  <p className="text-[13px] font-medium text-gray-900">
                    Per-golden scores <span className="font-normal text-gray-400">({selected.bestId})</span>
                  </p>
                </div>
                <table className="w-full text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-gray-100 text-[11px] uppercase tracking-wide text-gray-500">
                      <th className="px-4 py-2 font-medium">Input</th>
                      <th className="px-4 py-2 font-medium">Expected</th>
                      <th className="px-4 py-2 font-medium">Actual</th>
                      <th className="px-4 py-2 font-medium">Aggregate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bestScores.map((score) => (
                      <tr key={score.goldenId} className="border-b border-gray-50 align-top last:border-0">
                        <td className="max-w-64 px-4 py-2 text-gray-700">{score.input}</td>
                        <td className="max-w-64 px-4 py-2 text-gray-500">{score.expectedOutput ?? "—"}</td>
                        <td className="max-w-64 px-4 py-2 text-gray-700">{score.actualOutput}</td>
                        <td className="px-4 py-2 font-medium text-gray-900">{score.aggregate.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
