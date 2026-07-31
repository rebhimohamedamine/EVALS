"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Bot, Check, Loader2, Sparkles, X } from "lucide-react";

import {
  fetchPromptOptimizationReport,
  runPromptOptimization,
} from "@/lib/api/prompt-optimizations";
import { fetchEvalDatasets, fetchLLMJudgeIntegrations } from "@/lib/api/evaluation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { EvalDataset } from "@/types/evaluation";
import type { LLMJudgeIntegration } from "@/lib/api/evaluation";
import type {
  PromptJson,
  PromptOptimizationReport,
  PromptOptimizationsWorkspaceData,
} from "@/types/prompt-optimizations";

const ACTIVE_PROJECT_STORAGE_KEY = "evals-active-project-id";

const PROVIDER_LOGOS: Record<string, string> = {
  openai: "/providers/openai.svg",
  anthropic: "/providers/anthropic.svg",
  gemini: "/providers/gemini.svg",
  ollama: "/providers/ollama.svg",
  azure_openai: "/providers/azure.svg",
  vertex: "/providers/vertex.svg",
  openai_compatible: "/providers/compatible.svg",
};

const DEFAULT_PROMPT = [
  "Classify the input.",
  "Return only the expected label style from the dataset.",
  "",
  "Text: {{input}}",
].join("\n");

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

type RunFormState = {
  projectId: string;
  datasetId: string;
  algorithm: "GEPA" | "MIPROv2";
  label: string;
  iterations: number;
  maxExamples: number;
  integrationId: string;
  promptTemplate: string;
  saveToPromptStudio: boolean;
};

export function PromptStudioWorkspace({
  data: initialData,
}: {
  data: PromptOptimizationsWorkspaceData;
}) {
  const [tab, setTab] = useState<"optimize" | "history">("optimize");
  const [reports, setReports] = useState(initialData.reports);
  const [selected, setSelected] = useState<PromptOptimizationReport | null>(initialData.selected);
  const [datasets, setDatasets] = useState<EvalDataset[]>([]);
  const [integrations, setIntegrations] = useState<LLMJudgeIntegration[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [running, setRunning] = useState(false);
  const [studioSaved, setStudioSaved] = useState<string | null>(null);
  const [showLlmPicker, setShowLlmPicker] = useState(false);

  const [form, setForm] = useState<RunFormState>({
    projectId: "",
    datasetId: "",
    algorithm: "GEPA",
    label: "",
    iterations: 3,
    maxExamples: 8,
    integrationId: "",
    promptTemplate: DEFAULT_PROMPT,
    saveToPromptStudio: true,
  });

  useEffect(() => {
    const projectId =
      window.localStorage.getItem(ACTIVE_PROJECT_STORAGE_KEY)?.trim() ||
      initialData.selected?.projectId ||
      initialData.reports[0]?.projectId ||
      "";
    setForm((current) => ({ ...current, projectId }));
  }, [initialData.reports, initialData.selected?.projectId]);

  useEffect(() => {
    if (!form.projectId) return;
    let cancelled = false;
    void Promise.all([
      fetchEvalDatasets(form.projectId).catch(() => []),
      fetchLLMJudgeIntegrations(form.projectId).catch(() => []),
    ]).then(([nextDatasets, nextIntegrations]) => {
      if (cancelled) return;
      setDatasets(nextDatasets);
      setIntegrations(nextIntegrations.filter((item) => item.enabled));
      setForm((current) => ({
        ...current,
        datasetId: current.datasetId || nextDatasets[0]?.id || "",
        integrationId:
          current.integrationId ||
          nextIntegrations.find((item) => item.isDefault)?.id ||
          nextIntegrations[0]?.id ||
          "",
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [form.projectId]);

  async function handleSelectReport(id: string) {
    if (!id || id === selected?.id) return;
    setLoadingReport(true);
    setLoadError(null);
    try {
      const report = await fetchPromptOptimizationReport(id);
      setSelected(report);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Unable to load this optimization report.",
      );
    } finally {
      setLoadingReport(false);
    }
  }

  async function handleRun() {
    if (!form.projectId || !form.datasetId || !form.promptTemplate.trim() || running) return;
    setRunning(true);
    setRunError(null);
    setStudioSaved(null);
    try {
      const { report, promptStudio } = await runPromptOptimization({
        projectId: form.projectId,
        datasetId: form.datasetId,
        promptTemplate: form.promptTemplate,
        algorithm: form.algorithm,
        label: form.label.trim() || undefined,
        iterations: form.iterations,
        maxExamples: form.maxExamples,
        integrationId: form.integrationId || undefined,
        saveToPromptStudio: form.saveToPromptStudio,
      });
      setReports((current) => [
        {
          id: report.id,
          projectId: report.projectId,
          label: report.label,
          algorithm: report.algorithm,
          bestId: report.bestId,
          goldenCount: report.goldenCount,
          baselineScore: report.baselineScore,
          bestScore: report.bestScore,
          createdAt: report.createdAt,
        },
        ...current,
      ]);
      setSelected(report);
      setTab("history");
      if (promptStudio) {
        setStudioSaved(`${promptStudio.promptId} v${promptStudio.version}`);
      }
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Prompt optimization failed.");
    } finally {
      setRunning(false);
    }
  }

  if (initialData.error) {
    return (
      <section className="border-y border-red-200 bg-red-50 px-6 py-8">
        <div className="flex gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          <div>
            <h1 className="font-semibold text-red-900">Prompt Studio could not be loaded</h1>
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
  const bestPrompt = selected ? selected.prompts[selected.bestId] : undefined;
  const bestScores = selected ? (selected.scores[selected.bestId] ?? []) : [];
  const selectedIntegration =
    integrations.find((item) => item.id === form.integrationId) ?? null;

  return (
    <div className="min-h-[calc(100vh-5rem)] w-full min-w-0 bg-white">
      <header className="border-b border-gray-200 px-5 py-5">
        <h1 className="text-xl font-semibold text-gray-900">Prompt Studio</h1>
        <p className="mt-1 text-[13px] text-gray-500">
          Improve prompts on a dataset using GEPA or MIPROv2, then review score lift and save the
          best version.
        </p>
        <div className="mt-4 flex gap-2">
          <Button
            type="button"
            variant={tab === "optimize" ? "default" : "outline"}
            className="h-8 px-3 text-[13px]"
            onClick={() => setTab("optimize")}
          >
            Optimize
          </Button>
          <Button
            type="button"
            variant={tab === "history" ? "default" : "outline"}
            className="h-8 px-3 text-[13px]"
            onClick={() => setTab("history")}
          >
            History
          </Button>
        </div>
      </header>

      {tab === "optimize" ? (
        <section className="grid gap-6 px-5 py-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                Base prompt <span className="text-red-500">*</span>
              </label>
              <textarea
                value={form.promptTemplate}
                onChange={(event) =>
                  setForm((current) => ({ ...current, promptTemplate: event.target.value }))
                }
                rows={14}
                className="w-full rounded-md border border-gray-200 px-3 py-2 font-mono text-[13px] text-gray-900"
                placeholder="Include {{input}} where the dataset example should be injected"
              />
              <p className="mt-1.5 text-xs text-gray-500">
                Use <code className="rounded bg-gray-100 px-1">{"{{input}}"}</code> as the example
                placeholder.
              </p>
            </div>
          </div>

          <aside className="space-y-4 rounded-xl border border-gray-200 bg-gray-50/70 p-4">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#534AB7]" />
              <p className="text-sm font-medium text-gray-900">Run configuration</p>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                Project id
              </label>
              <Input
                value={form.projectId}
                onChange={(event) =>
                  setForm((current) => ({ ...current, projectId: event.target.value }))
                }
                className="h-9"
                placeholder="Active project id"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                Dataset <span className="text-red-500">*</span>
              </label>
              <select
                className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-sm"
                value={form.datasetId}
                onChange={(event) =>
                  setForm((current) => ({ ...current, datasetId: event.target.value }))
                }
              >
                <option value="">Select dataset</option>
                {datasets.map((dataset) => (
                  <option key={dataset.id} value={dataset.id}>
                    {dataset.name}
                  </option>
                ))}
              </select>
              {datasets.length === 0 ? (
                <p className="mt-1.5 text-xs text-amber-700">No datasets found for this project.</p>
              ) : null}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                Algorithm
              </label>
              <select
                className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-sm"
                value={form.algorithm}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    algorithm: event.target.value as "GEPA" | "MIPROv2",
                  }))
                }
              >
                <option value="GEPA">GEPA</option>
                <option value="MIPROv2">MIPROv2</option>
              </select>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                  LLM
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  aria-label="Choose LLM"
                  title="Choose LLM"
                  onClick={() => setShowLlmPicker((open) => !open)}
                  data-test="prompt-studio-llm-picker"
                >
                  <Bot className="h-4 w-4" />
                </Button>
              </div>

              {selectedIntegration ? (
                  <button
                    type="button"
                    className="flex h-10 w-full items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-left text-sm text-gray-900 hover:border-gray-300"
                    onClick={() => setShowLlmPicker(true)}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={
                        PROVIDER_LOGOS[selectedIntegration.provider] ??
                        "/providers/compatible.svg"
                      }
                      alt=""
                      className="h-4 w-4 shrink-0"
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {selectedIntegration.name}
                      <span className="text-gray-400"> · {selectedIntegration.config.model}</span>
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="flex h-10 w-full items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-left text-sm text-gray-900 hover:border-gray-300"
                    onClick={() => setShowLlmPicker(true)}
                  >
                    <Bot className="h-4 w-4 shrink-0 text-gray-400" />
                    <span className="text-gray-500">Default / EVAL_AGENT_URL</span>
                  </button>
                )}

              {integrations.length === 0 ? (
                <p className="mt-1.5 text-xs text-amber-700">
                  No LLM integrations for this project. Add one under Integrations.
                </p>
              ) : null}

              {showLlmPicker ? (
                <div className="fixed inset-0 z-50 flex items-start justify-center bg-gray-950/30 px-4 pt-24 backdrop-blur-sm">
                  <div className="w-full max-w-lg rounded-lg border border-gray-200 bg-white p-4 shadow-xl">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-semibold text-gray-950">Choose LLM</h2>
                        <p className="mt-1 text-sm text-gray-500">
                          Pick one of the configured integrations for this project.
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label="Close"
                        onClick={() => setShowLlmPicker(false)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>

                    <div className="max-h-80 space-y-2 overflow-y-auto">
                      <button
                        type="button"
                        className={`flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-left text-sm transition ${
                          form.integrationId === ""
                            ? "border-[#534AB7] bg-[#534AB7]/5"
                            : "border-gray-200 hover:bg-gray-50"
                        }`}
                        onClick={() => {
                          setForm((current) => ({ ...current, integrationId: "" }));
                          setShowLlmPicker(false);
                        }}
                      >
                        <Bot className="h-5 w-5 text-gray-500" />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium text-gray-900">Default</span>
                          <span className="block text-xs text-gray-500">
                            Project default integration or EVAL_AGENT_URL
                          </span>
                        </span>
                        {form.integrationId === "" ? (
                          <Check className="h-4 w-4 text-[#534AB7]" />
                        ) : null}
                      </button>

                      {integrations.map((integration) => {
                        const selected = form.integrationId === integration.id;
                        return (
                          <button
                            key={integration.id}
                            type="button"
                            className={`flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-left text-sm transition ${
                              selected
                                ? "border-[#534AB7] bg-[#534AB7]/5"
                                : "border-gray-200 hover:bg-gray-50"
                            }`}
                            onClick={() => {
                              setForm((current) => ({
                                ...current,
                                integrationId: integration.id,
                              }));
                              setShowLlmPicker(false);
                            }}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={
                                PROVIDER_LOGOS[integration.provider] ?? "/providers/compatible.svg"
                              }
                              alt=""
                              className="h-5 w-5 shrink-0"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block font-medium text-gray-900">
                                {integration.name}
                                {integration.isDefault ? (
                                  <span className="ml-1 text-[11px] font-normal text-gray-400">
                                    default
                                  </span>
                                ) : null}
                              </span>
                              <span className="block truncate text-xs text-gray-500">
                                {integration.provider} · {integration.config.model}
                              </span>
                            </span>
                            {selected ? <Check className="h-4 w-4 text-[#534AB7]" /> : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                  Iterations
                </label>
                <Input
                  type="number"
                  min={1}
                  max={12}
                  value={form.iterations}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      iterations: Number(event.target.value) || 1,
                    }))
                  }
                  className="h-9"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                  Max examples
                </label>
                <Input
                  type="number"
                  min={1}
                  max={50}
                  value={form.maxExamples}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      maxExamples: Number(event.target.value) || 1,
                    }))
                  }
                  className="h-9"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                Run label
              </label>
              <Input
                value={form.label}
                onChange={(event) =>
                  setForm((current) => ({ ...current, label: event.target.value }))
                }
                className="h-9"
                placeholder="Optional"
              />
            </div>

            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={form.saveToPromptStudio}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    saveToPromptStudio: event.target.checked,
                  }))
                }
              />
              Save best prompt into Prompt Studio registry
            </label>

            {runError ? (
              <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {runError}
              </p>
            ) : null}

            <Button
              type="button"
              className="h-10 w-full gap-2"
              disabled={
                running || !form.projectId || !form.datasetId || form.promptTemplate.trim().length === 0
              }
              onClick={handleRun}
            >
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {running ? "Optimizing…" : "Run optimization"}
            </Button>
            <p className="text-xs text-gray-500">
              Uses exact match + string similarity against dataset golden outputs.
            </p>
          </aside>
        </section>
      ) : (
        <>
          {reports.length === 0 ? (
            <div className="px-5 py-16 text-center">
              <Sparkles className="mx-auto h-7 w-7 text-gray-400" />
              <p className="mt-3 font-medium text-gray-900">No optimization runs yet</p>
              <p className="mx-auto mt-1 max-w-md text-[13px] text-gray-500">
                Switch to Optimize, pick a dataset, and run GEPA or MIPROv2.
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

              {studioSaved ? (
                <p className="mx-5 mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                  Best prompt saved to registry as {studioSaved}.
                </p>
              ) : null}

              {loadError ? (
                <div className="mx-5 mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {loadError}
                </div>
              ) : null}

              {loadingReport || !selected ? (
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
                      {
                        label: "Accepted iterations",
                        value: String(selected.acceptedIterations.length),
                      },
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
                        Base prompt{" "}
                        <span className="font-normal text-gray-400">(candidate-0)</span>
                      </p>
                      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-gray-50 p-3 text-[12px] leading-5 text-gray-800">
                        {promptText(basePrompt)}
                      </pre>
                    </div>
                    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                      <p className="text-[13px] font-medium text-gray-900">
                        Best prompt{" "}
                        <span className="font-normal text-gray-400">({selected.bestId})</span>
                      </p>
                      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-gray-50 p-3 text-[12px] leading-5 text-gray-800">
                        {promptText(bestPrompt)}
                      </pre>
                    </div>
                  </section>

                  <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
                    <div className="border-b border-gray-200 px-4 py-3">
                      <p className="text-[13px] font-medium text-gray-900">Accepted iterations</p>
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
                            <th className="px-4 py-2 font-medium">Before</th>
                            <th className="px-4 py-2 font-medium">After</th>
                            <th className="px-4 py-2 font-medium">Delta</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selected.acceptedIterations.map((iteration) => (
                            <tr key={iteration.iteration} className="border-b border-gray-50">
                              <td className="px-4 py-2">{iteration.iteration}</td>
                              <td className="px-4 py-2">
                                {iteration.beforeId} → {iteration.afterId}
                              </td>
                              <td className="px-4 py-2">{formatScore(iteration.beforeScore)}</td>
                              <td className="px-4 py-2">{formatScore(iteration.afterScore)}</td>
                              <td className="px-4 py-2">+{iteration.delta.toFixed(3)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>

                  <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
                    <div className="border-b border-gray-200 px-4 py-3">
                      <p className="text-[13px] font-medium text-gray-900">
                        Best candidate scores
                      </p>
                    </div>
                    <div className="max-h-96 overflow-auto">
                      <table className="w-full text-left text-[13px]">
                        <thead>
                          <tr className="border-b border-gray-100 text-[11px] uppercase tracking-wide text-gray-500">
                            <th className="px-4 py-2 font-medium">#</th>
                            <th className="px-4 py-2 font-medium">Input</th>
                            <th className="px-4 py-2 font-medium">Expected</th>
                            <th className="px-4 py-2 font-medium">Actual</th>
                            <th className="px-4 py-2 font-medium">Score</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bestScores.map((score) => (
                            <tr key={`${score.goldenId}-${score.goldenIndex}`} className="border-b border-gray-50">
                              <td className="px-4 py-2">{score.goldenIndex + 1}</td>
                              <td className="max-w-[180px] truncate px-4 py-2">{score.input}</td>
                              <td className="max-w-[140px] truncate px-4 py-2">
                                {score.expectedOutput ?? "—"}
                              </td>
                              <td className="max-w-[140px] truncate px-4 py-2">
                                {score.actualOutput}
                              </td>
                              <td className="px-4 py-2">{formatScore(score.aggregate)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
