"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import {
  fetchPromptOptimizationReport,
  runPromptOptimizationStream,
} from "@/lib/api/prompt-optimizations";
import {
  addExamplesToDataset,
  createEvalDataset,
  fetchEvalConnectors,
  fetchEvalDatasetWithExamples,
  fetchEvalDatasets,
  fetchLLMJudgeIntegrations,
} from "@/lib/api/evaluation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PromptOptimizationRunView } from "@/components/prompt-optimizations/PromptOptimizationRunView";
import type { DatasetExample, EvalDataset } from "@/types/evaluation";
import type { LLMJudgeIntegration } from "@/lib/api/evaluation";
import type { EvalConnector } from "@/types/nocode-pipeline";
import type {
  PromptOptimizationLiveTrial,
  PromptOptimizationLogLine,
  PromptOptimizationReport,
  PromptOptimizationTargetType,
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

type ChatRole = "system" | "user" | "assistant";
type MetricType = "equals" | "json_schema" | "geval" | "levenshtein";
type AlgorithmType = "GEPA" | "MIPROv2";

type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
};

const ALGORITHM_OPTIONS: Array<{
  value: AlgorithmType;
  label: string;
}> = [
  { value: "GEPA", label: "GEPA" },
  { value: "MIPROv2", label: "MIPROv2" },
];

const TARGET_OPTIONS: Array<{
  value: PromptOptimizationTargetType;
  label: string;
}> = [
  { value: "llm_integration", label: "LLM integration" },
  { value: "connector", label: "Project connector" },
  { value: "agentUrl", label: "Agent URL" },
  { value: "eval_agent", label: "EVAL_AGENT_URL" },
];

const METRIC_OPTIONS: Array<{
  value: MetricType;
  label: string;
}> = [
  { value: "equals", label: "Equals" },
  { value: "json_schema", label: "JSON Schema Validator" },
  { value: "geval", label: "Custom (G-Eval)" },
  { value: "levenshtein", label: "Levenshtein" },
];

function newMessage(role: ChatRole, content: string): ChatMessage {
  return {
    id: `${role}-${Math.random().toString(36).slice(2, 9)}`,
    role,
    content,
  };
}

function createDefaultMessages(): ChatMessage[] {
  return [
    newMessage("system", "You're an assistant."),
    newMessage("user", "{{input}}"),
  ];
}

function formatScore(score: number | null | undefined): string {
  return score === null || score === undefined ? "—" : score.toFixed(3);
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString();
}

function samplePayloadFromExample(example: DatasetExample): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    input: example.input,
    question: example.input,
    answer: example.goldenOutput,
    expected_output: example.goldenOutput,
    goldenOutput: example.goldenOutput,
  };
  if (example.context) payload.context = example.context;
  for (const [key, value] of Object.entries(example.metadata ?? {})) {
    payload[key] = value;
  }
  return payload;
}

function datasetVariablesFromSample(sample: Record<string, unknown> | null): string[] {
  if (!sample) return ["input", "answer"];
  return Object.keys(sample);
}

type RunFormState = {
  projectId: string;
  name: string;
  datasetId: string;
  algorithm: AlgorithmType;
  metric: MetricType;
  label: string;
  iterations: number;
  maxExamples: number;
  integrationId: string;
  targetType: PromptOptimizationTargetType;
  connectorId: string;
  agentUrl: string;
  gepaParetoSize: number;
  gepaMinibatchSize: number;
  gepaPatience: number;
  miprov2NumCandidates: number;
  miprov2NumTrials: number;
  miprov2MinibatchSize: number;
  miprov2SearchStrategy: "tpe" | "epsilon_greedy";
  maxConcurrent: number;
  messages: ChatMessage[];
  saveToPromptStudio: boolean;
  caseSensitive: boolean;
  jsonSchema: string;
  taskIntroduction: string;
  evaluationCriteria: string;
};

export function PromptStudioWorkspace({
  data: initialData,
  projectId: lockedProjectId,
}: {
  data: PromptOptimizationsWorkspaceData;
  projectId?: string;
}) {
  const [tab, setTab] = useState<"optimize" | "history" | "run">("optimize");
  const [reports, setReports] = useState(initialData.reports);
  const [selected, setSelected] = useState<PromptOptimizationReport | null>(initialData.selected);
  const [datasets, setDatasets] = useState<EvalDataset[]>([]);
  const [integrations, setIntegrations] = useState<LLMJudgeIntegration[]>([]);
  const [connectors, setConnectors] = useState<EvalConnector[]>([]);
  const [datasetSample, setDatasetSample] = useState<Record<string, unknown> | null>(null);
  const [sampleExpanded, setSampleExpanded] = useState(false);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [running, setRunning] = useState(false);
  const [studioSaved, setStudioSaved] = useState<string | null>(null);
  const [showLlmPicker, setShowLlmPicker] = useState(false);
  const [metricMenuOpen, setMetricMenuOpen] = useState(false);
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [liveLogs, setLiveLogs] = useState<PromptOptimizationLogLine[]>([]);
  const [liveTrials, setLiveTrials] = useState<PromptOptimizationLiveTrial[]>([]);
  const [livePercent, setLivePercent] = useState(0);
  const [liveReport, setLiveReport] = useState<PromptOptimizationReport | null>(null);
  const [liveConfig, setLiveConfig] = useState<Record<string, string>>({});

  const [form, setForm] = useState<RunFormState>({
    projectId: lockedProjectId?.trim() || "",
    name: "Prompt optimization",
    datasetId: "",
    algorithm: "GEPA",
    metric: "geval",
    label: "",
    iterations: 5,
    maxExamples: 8,
    integrationId: "",
    targetType: "llm_integration",
    connectorId: "",
    agentUrl: "",
    gepaParetoSize: 3,
    gepaMinibatchSize: 8,
    gepaPatience: 3,
    miprov2NumCandidates: 10,
    miprov2NumTrials: 30,
    miprov2MinibatchSize: 25,
    miprov2SearchStrategy: "tpe",
    maxConcurrent: 1,
    messages: createDefaultMessages(),
    saveToPromptStudio: true,
    caseSensitive: false,
    jsonSchema: '{\n  "type": "object",\n  "required": ["label"],\n  "properties": {\n    "label": { "type": "string" }\n  }\n}',
    taskIntroduction:
      "You are evaluating how well an AI assistant answers questions based on context.",
    evaluationCriteria:
      "Score the LLM output between 0 and 10 against the expected answer {{answer}}.",
  });

  useEffect(() => {
    const projectId =
      lockedProjectId?.trim() ||
      window.localStorage.getItem(ACTIVE_PROJECT_STORAGE_KEY)?.trim() ||
      initialData.selected?.projectId ||
      initialData.reports[0]?.projectId ||
      "";
    setForm((current) => ({ ...current, projectId }));
  }, [initialData.reports, initialData.selected?.projectId, lockedProjectId]);

  useEffect(() => {
    if (!form.projectId) return;
    let cancelled = false;
    void Promise.all([
      fetchEvalDatasets(form.projectId).catch(() => []),
      fetchLLMJudgeIntegrations(form.projectId).catch(() => []),
      fetchEvalConnectors(form.projectId).catch(() => []),
    ]).then(([nextDatasets, nextIntegrations, nextConnectors]) => {
      if (cancelled) return;
      setDatasets(nextDatasets);
      setIntegrations(nextIntegrations.filter((item) => item.enabled));
      setConnectors(nextConnectors);
      setForm((current) => ({
        ...current,
        datasetId: current.datasetId || nextDatasets[0]?.id || "",
        integrationId:
          current.integrationId ||
          nextIntegrations.find((item) => item.isDefault)?.id ||
          nextIntegrations[0]?.id ||
          "",
        connectorId: current.connectorId || nextConnectors[0]?.id || "",
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [form.projectId]);

  useEffect(() => {
    if (!form.datasetId) {
      setDatasetSample(null);
      return;
    }
    let cancelled = false;
    setSampleLoading(true);
    void fetchEvalDatasetWithExamples(form.datasetId)
      .then(({ examples }) => {
        if (cancelled) return;
        const first = examples[0];
        setDatasetSample(first ? samplePayloadFromExample(first) : null);
      })
      .catch(() => {
        if (!cancelled) setDatasetSample(null);
      })
      .finally(() => {
        if (!cancelled) setSampleLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [form.datasetId]);

  const datasetVariables = useMemo(
    () => datasetVariablesFromSample(datasetSample),
    [datasetSample],
  );
  const selectedMetric = METRIC_OPTIONS.find((item) => item.value === form.metric);
  const selectedIntegration =
    integrations.find((item) => item.id === form.integrationId) ?? null;
  const targetReady =
    form.targetType === "llm_integration" ||
    form.targetType === "eval_agent" ||
    (form.targetType === "connector" && Boolean(form.connectorId)) ||
    (form.targetType === "agentUrl" && Boolean(form.agentUrl.trim()));
  const canRun =
    Boolean(form.projectId) &&
    Boolean(form.datasetId) &&
    form.messages.some((message) => message.content.trim().length > 0) &&
    targetReady &&
    !running;

  async function handleSelectReport(id: string) {
    if (!id) return;
    setLoadingReport(true);
    setLoadError(null);
    try {
      const report = await fetchPromptOptimizationReport(id);
      setSelected(report);
      setLiveReport(report);
      setLiveTrials([]);
      setLiveLogs([
        {
          id: `history-${report.id}`,
          level: "info",
          message: `Loaded completed run ${report.label} (${report.algorithm})`,
          at: report.createdAt,
        },
      ]);
      setLivePercent(100);
      setLiveConfig({
        Algorithm: report.algorithm,
        "Best candidate": report.bestId,
        Goldens: String(report.goldenCount),
      });
      setTab("run");
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Unable to load this optimization report.",
      );
    } finally {
      setLoadingReport(false);
    }
  }

  async function handleCreateDemoDataset() {
    if (!form.projectId || creatingDemo) return;
    setCreatingDemo(true);
    setRunError(null);
    try {
      const dataset = await createEvalDataset({
        projectId: form.projectId,
        name: "Prompt Studio Demo — Q&A",
        description: "Tiny goldens for testing Prompt Studio optimization (equals metric).",
      });
      await addExamplesToDataset(dataset.id, [
        {
          input: "What is the capital of France?",
          goldenOutput: "Paris",
          metadata: { expected_behavior: "answer" },
        },
        {
          input: "What is 2 + 2?",
          goldenOutput: "4",
          metadata: { expected_behavior: "answer" },
        },
        {
          input: "Who wrote Hamlet?",
          goldenOutput: "William Shakespeare",
          metadata: { expected_behavior: "answer" },
        },
        {
          input: "What color is the sky on a clear day?",
          goldenOutput: "Blue",
          metadata: { expected_behavior: "answer" },
        },
        {
          input: "Name the largest planet in our solar system.",
          goldenOutput: "Jupiter",
          metadata: { expected_behavior: "answer" },
        },
      ]);
      const nextDatasets = await fetchEvalDatasets(form.projectId);
      setDatasets(nextDatasets);
      setForm((current) => ({
        ...current,
        datasetId: dataset.id,
        metric: "equals",
        name: "Prompt Studio Demo optimization",
        messages: [
          newMessage("system", "Answer the question with a short factual reply. No preamble."),
          newMessage("user", "{{input}}"),
        ],
        iterations: 3,
        maxExamples: 5,
      }));
    } catch (error) {
      setRunError(
        error instanceof Error ? error.message : "Failed to create demo dataset.",
      );
    } finally {
      setCreatingDemo(false);
    }
  }

  async function handleRun() {
    if (!canRun) return;
    setRunning(true);
    setRunError(null);
    setStudioSaved(null);
    setLiveLogs([]);
    setLiveTrials([]);
    setLivePercent(0);
    setLiveReport(null);
    setLiveConfig({
      Algorithm: form.algorithm,
      Target: form.targetType,
      Metric: form.metric,
      Dataset: datasets.find((item) => item.id === form.datasetId)?.name ?? form.datasetId,
      Iterations: String(
        form.algorithm === "MIPROv2" ? form.miprov2NumTrials : form.iterations,
      ),
      "Max examples": String(form.maxExamples),
    });
    setTab("run");

    try {
      const target =
        form.targetType === "connector"
          ? { type: "connector" as const, id: form.connectorId }
          : form.targetType === "agentUrl"
            ? { type: "agentUrl" as const, url: form.agentUrl.trim() }
            : form.targetType === "eval_agent"
              ? { type: "eval_agent" as const }
              : {
                  type: "llm_integration" as const,
                  id: form.integrationId || undefined,
                };

      const { report, promptStudio } = await runPromptOptimizationStream(
        {
          projectId: form.projectId,
          datasetId: form.datasetId,
          messages: form.messages.map(({ role, content }) => ({ role, content })),
          algorithm: form.algorithm,
          label: form.label.trim() || form.name.trim() || undefined,
          iterations: form.algorithm === "GEPA" ? form.iterations : form.miprov2NumTrials,
          maxExamples: form.maxExamples,
          metric: form.metric,
          metricParams: {
            caseSensitive: form.caseSensitive,
            jsonSchema: form.metric === "json_schema" ? form.jsonSchema : undefined,
            taskIntroduction: form.metric === "geval" ? form.taskIntroduction : undefined,
            evaluationCriteria: form.metric === "geval" ? form.evaluationCriteria : undefined,
            referenceKey: "goldenOutput",
          },
          target,
          gepa:
            form.algorithm === "GEPA"
              ? {
                  iterations: form.iterations,
                  paretoSize: form.gepaParetoSize,
                  minibatchSize: form.gepaMinibatchSize,
                  patience: form.gepaPatience,
                }
              : undefined,
          miprov2:
            form.algorithm === "MIPROv2"
              ? {
                  numCandidates: form.miprov2NumCandidates,
                  numTrials: form.miprov2NumTrials,
                  minibatchSize: form.miprov2MinibatchSize,
                  searchStrategy: form.miprov2SearchStrategy,
                }
              : undefined,
          runConfig: {
            maxConcurrent: form.maxConcurrent,
          },
          integrationId: form.integrationId || undefined,
          saveToPromptStudio: form.saveToPromptStudio,
        },
        (event) => {
          if (event.type === "log") {
            setLiveLogs((current) => [
              ...current,
              {
                id: `${Date.now()}-${current.length}`,
                level: event.level,
                message: event.message,
                at: new Date().toISOString(),
              },
            ]);
          }
          if (event.type === "trial") {
            setLivePercent(event.percent);
            setLiveTrials((current) => {
              const without = current.filter((item) => item.candidateId !== event.candidateId);
              return [
                ...without,
                {
                  candidateId: event.candidateId,
                  score: event.score,
                  accepted: event.accepted,
                  bestId: event.bestId,
                  bestScore: event.bestScore,
                  prompt: event.prompt,
                  iteration: event.iteration,
                  totalIterations: event.totalIterations,
                  percent: event.percent,
                  metric: event.metric,
                },
              ];
            });
          }
          if (event.type === "result") {
            setLiveReport(event.report);
            setLivePercent(100);
          }
        },
      );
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
      setLiveReport(report);
      if (promptStudio) {
        setStudioSaved(`${promptStudio.promptId} v${promptStudio.version}`);
      }
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Prompt optimization failed.");
      setLiveLogs((current) => [
        ...current,
        {
          id: `err-${Date.now()}`,
          level: "error",
          message: error instanceof Error ? error.message : "Prompt optimization failed.",
          at: new Date().toISOString(),
        },
      ]);
    } finally {
      setRunning(false);
    }
  }

  function updateMessage(id: string, patch: Partial<ChatMessage>) {
    setForm((current) => ({
      ...current,
      messages: current.messages.map((message) =>
        message.id === id ? { ...message, ...patch } : message,
      ),
    }));
  }

  function removeMessage(id: string) {
    setForm((current) => ({
      ...current,
      messages:
        current.messages.length <= 1
          ? current.messages
          : current.messages.filter((message) => message.id !== id),
    }));
  }

  function insertVariable(variable: string) {
    const token = `{{${variable}}}`;
    setForm((current) => {
      const last = current.messages[current.messages.length - 1];
      if (!last) return current;
      return {
        ...current,
        messages: current.messages.map((message) =>
          message.id === last.id
            ? { ...message, content: `${message.content}${token}` }
            : message,
        ),
      };
    });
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

  if (tab === "run") {
    return (
      <PromptOptimizationRunView
        title={liveReport?.label ?? form.name ?? "Optimization run"}
        running={running}
        percent={livePercent}
        logs={liveLogs}
        liveTrials={liveTrials}
        report={liveReport}
        configSummary={liveConfig}
        onBack={() => setTab(running ? "optimize" : "history")}
      />
    );
  }

  return (
    <div className="min-h-[calc(100vh-5rem)] w-full min-w-0 bg-white">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-gray-200 px-5 py-5">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">
            {tab === "optimize" ? "Optimize a prompt" : "Prompt Studio"}
          </h1>
          <p className="mt-1 text-[13px] text-gray-500">
            {tab === "optimize"
              ? "Configure your setup and let Prompt Studio automatically find the best prompt."
              : "Open any completed run to compare all trial versions and scores."}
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
        </div>
        {tab === "optimize" ? (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-9"
              onClick={() => setTab("history")}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="h-9 gap-2"
              disabled={!canRun}
              onClick={handleRun}
              data-test="prompt-studio-optimize"
            >
              {running ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {running ? "Optimizing…" : "Optimize prompt"}
            </Button>
          </div>
        ) : null}
      </header>

      {tab === "optimize" ? (
        <section className="grid gap-6 px-5 py-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-900">Name</label>
              <Input
                value={form.name}
                onChange={(event) =>
                  setForm((current) => ({ ...current, name: event.target.value }))
                }
                className="h-9"
                placeholder="Opik chatbot optimization"
              />
            </div>

            <div className="rounded-lg border border-gray-200">
              <div className="flex items-center justify-between gap-3 border-b border-gray-200 px-3 py-2">
                <p className="text-sm font-medium text-gray-900">Prompt</p>
                <button
                  type="button"
                  className="flex h-8 max-w-[240px] items-center gap-2 rounded-md border border-gray-200 bg-white px-2.5 text-left text-xs text-gray-800 hover:border-gray-300"
                  onClick={() => setShowLlmPicker(true)}
                  data-test="prompt-studio-llm-picker"
                >
                  {selectedIntegration ? (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={
                          PROVIDER_LOGOS[selectedIntegration.provider] ??
                          "/providers/compatible.svg"
                        }
                        alt=""
                        className="h-3.5 w-3.5 shrink-0"
                      />
                      <span className="truncate">
                        {selectedIntegration.name}
                        <span className="text-gray-400"> · {selectedIntegration.config.model}</span>
                      </span>
                    </>
                  ) : (
                    <>
                      <Bot className="h-3.5 w-3.5 text-gray-400" />
                      <span className="text-gray-500">Choose model</span>
                    </>
                  )}
                </button>
              </div>

              <div className="space-y-3 p-3">
                {form.messages.map((message) => (
                  <div
                    key={message.id}
                    className="rounded-md border border-gray-200 bg-gray-50/60"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-gray-200 px-3 py-2">
                      <select
                        className="h-8 rounded-md border border-gray-200 bg-white px-2 text-sm"
                        value={message.role}
                        onChange={(event) =>
                          updateMessage(message.id, {
                            role: event.target.value as ChatRole,
                          })
                        }
                      >
                        <option value="system">System</option>
                        <option value="user">User</option>
                        <option value="assistant">Assistant</option>
                      </select>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          aria-label="Copy message"
                          onClick={() => void navigator.clipboard.writeText(message.content)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-red-600"
                          aria-label="Delete message"
                          disabled={form.messages.length <= 1}
                          onClick={() => removeMessage(message.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                    <textarea
                      value={message.content}
                      onChange={(event) =>
                        updateMessage(message.id, { content: event.target.value })
                      }
                      rows={message.role === "system" ? 3 : 4}
                      className="w-full resize-y bg-transparent px-3 py-2 font-mono text-[13px] text-gray-900 outline-none"
                      placeholder={
                        message.role === "user"
                          ? "Use {{variable_name}} to reference dataset fields"
                          : "System instructions"
                      }
                    />
                  </div>
                ))}

                <p className="text-xs text-gray-500">
                  Use <code className="rounded bg-gray-100 px-1">{"{{variable_name}}"}</code> syntax
                  to reference dataset variables
                  {datasetVariables.length > 0
                    ? `: ${datasetVariables
                        .slice(0, 6)
                        .map((name) => `{{${name}}}`)
                        .join(", ")}`
                    : "."}
                </p>

                <Button
                  type="button"
                  variant="outline"
                  className="h-8 gap-1.5"
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      messages: [...current.messages, newMessage("user", "")],
                    }))
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  Message
                </Button>
              </div>
            </div>
          </div>

          <aside className="space-y-4 rounded-xl border border-gray-200 bg-gray-50/70 p-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-900">Algorithm</label>
              <select
                className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-sm"
                value={form.algorithm}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    algorithm: event.target.value as AlgorithmType,
                  }))
                }
              >
                {ALGORITHM_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-900">
                Execution target
              </label>
              <select
                className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-sm"
                value={form.targetType}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    targetType: event.target.value as PromptOptimizationTargetType,
                  }))
                }
                data-test="prompt-studio-target-type"
              >
                {TARGET_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>

              {form.targetType === "connector" ? (
                <select
                  className="mt-2 h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-sm"
                  value={form.connectorId}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, connectorId: event.target.value }))
                  }
                  data-test="prompt-studio-connector"
                >
                  <option value="">Select connector</option>
                  {connectors.map((connector) => (
                    <option key={connector.id} value={connector.id}>
                      {connector.name}
                    </option>
                  ))}
                </select>
              ) : null}

              {form.targetType === "agentUrl" ? (
                <Input
                  className="mt-2 h-9"
                  value={form.agentUrl}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, agentUrl: event.target.value }))
                  }
                  placeholder="https://agent.example.com/run"
                  data-test="prompt-studio-agent-url"
                />
              ) : null}
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-900">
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
              <Button
                type="button"
                variant="outline"
                className="mt-2 h-8 w-full gap-1.5 text-xs"
                disabled={!form.projectId || creatingDemo}
                onClick={handleCreateDemoDataset}
                data-test="prompt-studio-create-demo-dataset"
              >
                {creatingDemo ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                {creatingDemo ? "Creating demo dataset…" : "Create demo dataset"}
              </Button>
              {datasets.length === 0 ? (
                <p className="mt-1.5 text-xs text-amber-700">
                  No datasets yet — create the demo set to test quickly.
                </p>
              ) : null}

              {form.datasetId ? (
                <div className="mt-2 overflow-hidden rounded-md border border-gray-200 bg-white">
                  <div className="flex h-8 items-center justify-between gap-2 pr-2">
                    <button
                      type="button"
                      className="flex h-full flex-1 items-center gap-1 px-3 text-xs text-gray-500"
                      onClick={() => setSampleExpanded((open) => !open)}
                    >
                      {sampleExpanded ? (
                        <ChevronDown className="h-3 w-3 shrink-0" />
                      ) : (
                        <ChevronRight className="h-3 w-3 shrink-0" />
                      )}
                      <Crosshair className="h-3 w-3 shrink-0" />
                      View dataset item sample
                    </button>
                    {sampleExpanded && datasetSample ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label="Copy sample"
                        onClick={() =>
                          void navigator.clipboard.writeText(
                            JSON.stringify(datasetSample, null, 2),
                          )
                        }
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    ) : null}
                  </div>
                  {sampleExpanded ? (
                    <div className="border-t border-gray-100 px-3 py-2">
                      {sampleLoading ? (
                        <p className="text-xs text-gray-500">Loading sample…</p>
                      ) : datasetSample ? (
                        <pre className="max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-4 text-gray-800">
                          {JSON.stringify(datasetSample, null, 2)}
                        </pre>
                      ) : (
                        <p className="text-xs text-gray-500">No examples in this dataset.</p>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="relative">
              <label className="mb-1.5 block text-sm font-medium text-gray-900">Metric</label>
              <button
                type="button"
                className="flex h-9 w-full items-center justify-between rounded-md border border-gray-200 bg-white px-3 text-left text-sm text-gray-900"
                onClick={() => setMetricMenuOpen((open) => !open)}
              >
                <span>{selectedMetric?.label ?? "Select metric"}</span>
                <ChevronDown className="h-4 w-4 text-gray-400" />
              </button>
              {metricMenuOpen ? (
                <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-md border border-gray-200 bg-white shadow-lg">
                  {METRIC_OPTIONS.map((option) => {
                    const active = option.value === form.metric;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className={`flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-accent-soft ${
                          active ? "bg-accent-soft" : ""
                        }`}
                        onClick={() => {
                          setForm((current) => ({ ...current, metric: option.value }));
                          setMetricMenuOpen(false);
                        }}
                      >
                        <span className="min-w-0 flex-1 text-sm font-medium text-gray-900">
                          {option.label}
                        </span>
                        {active ? <Check className="h-4 w-4 text-[#1F4B4A]" /> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {(form.metric === "equals" || form.metric === "levenshtein") && (
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={form.caseSensitive}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      caseSensitive: event.target.checked,
                    }))
                  }
                />
                Case sensitive comparison
              </label>
            )}

            {form.metric === "json_schema" ? (
              <div>
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                  JSON schema
                </label>
                <textarea
                  value={form.jsonSchema}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, jsonSchema: event.target.value }))
                  }
                  rows={8}
                  className="w-full rounded-md border border-gray-200 bg-white px-3 py-2 font-mono text-[12px] text-gray-900"
                />
              </div>
            ) : null}

            {form.metric === "geval" ? (
              <div className="space-y-3 rounded-md border border-gray-200 bg-white p-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                    Task introduction
                  </label>
                  <textarea
                    value={form.taskIntroduction}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        taskIntroduction: event.target.value,
                      }))
                    }
                    rows={3}
                    className="w-full rounded-md border border-gray-200 px-3 py-2 text-[13px] text-gray-900"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                    Evaluation criteria
                  </label>
                  <textarea
                    value={form.evaluationCriteria}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        evaluationCriteria: event.target.value,
                      }))
                    }
                    rows={4}
                    className="w-full rounded-md border border-gray-200 px-3 py-2 text-[13px] text-gray-900"
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {datasetVariables.map((variable) => (
                      <button
                        key={variable}
                        type="button"
                        className="rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] text-gray-700 hover:border-[#1F4B4A] hover:text-[#1F4B4A]"
                        onClick={() => insertVariable(variable)}
                      >
                        {variable}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-3">
              {form.algorithm === "GEPA" ? (
                <>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                      Iterations
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={50}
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
                      Pareto size
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={form.gepaParetoSize}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          gepaParetoSize: Number(event.target.value) || 1,
                        }))
                      }
                      className="h-9"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                      Minibatch
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={form.gepaMinibatchSize}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          gepaMinibatchSize: Number(event.target.value) || 1,
                        }))
                      }
                      className="h-9"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                      Patience
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={form.gepaPatience}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          gepaPatience: Number(event.target.value) || 1,
                        }))
                      }
                      className="h-9"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                      Trials
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={form.miprov2NumTrials}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          miprov2NumTrials: Number(event.target.value) || 1,
                        }))
                      }
                      className="h-9"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                      Candidates
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={form.miprov2NumCandidates}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          miprov2NumCandidates: Number(event.target.value) || 1,
                        }))
                      }
                      className="h-9"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                      Minibatch
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={form.miprov2MinibatchSize}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          miprov2MinibatchSize: Number(event.target.value) || 1,
                        }))
                      }
                      className="h-9"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                      Search
                    </label>
                    <select
                      className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-sm"
                      value={form.miprov2SearchStrategy}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          miprov2SearchStrategy: event.target.value as
                            | "tpe"
                            | "epsilon_greedy",
                        }))
                      }
                      data-test="prompt-studio-search-strategy"
                    >
                      <option value="tpe">TPE (default)</option>
                      <option value="epsilon_greedy">Epsilon-greedy</option>
                    </select>
                  </div>
                </>
              )}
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
              <div>
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                  Concurrency
                </label>
                <Input
                  type="number"
                  min={1}
                  max={16}
                  value={form.maxConcurrent}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      maxConcurrent: Number(event.target.value) || 1,
                    }))
                  }
                  className="h-9"
                  data-test="prompt-studio-max-concurrent"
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
                placeholder="Optional override"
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
          </aside>
        </section>
      ) : (
        <>
          {reports.length === 0 ? (
            <div className="px-5 py-16 text-center">
              <Sparkles className="mx-auto h-7 w-7 text-gray-400" />
              <p className="mt-3 font-medium text-gray-900">No optimization runs yet</p>
              <p className="mx-auto mt-1 max-w-md text-[13px] text-gray-500">
                Switch to Optimize, create the demo dataset, and run GEPA or MIPROv2 to watch live
                evolution.
              </p>
            </div>
          ) : (
            <div className="space-y-4 px-5 py-6">
              {studioSaved ? (
                <p className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                  Best prompt saved to registry as {studioSaved}.
                </p>
              ) : null}
              {loadError ? (
                <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {loadError}
                </div>
              ) : null}
              <div className="overflow-hidden rounded-xl border border-gray-200">
                <table className="w-full text-left text-[13px]">
                  <thead className="bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-3 font-medium">Run</th>
                      <th className="px-4 py-3 font-medium">Algorithm</th>
                      <th className="px-4 py-3 font-medium">Baseline</th>
                      <th className="px-4 py-3 font-medium">Best</th>
                      <th className="px-4 py-3 font-medium">Created</th>
                      <th className="px-4 py-3 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map((report) => (
                      <tr key={report.id} className="border-t border-gray-100">
                        <td className="px-4 py-3 font-medium text-gray-900">{report.label}</td>
                        <td className="px-4 py-3 text-gray-600">{report.algorithm}</td>
                        <td className="px-4 py-3">{formatScore(report.baselineScore)}</td>
                        <td className="px-4 py-3">{formatScore(report.bestScore)}</td>
                        <td className="px-4 py-3 text-gray-500">{formatDate(report.createdAt)}</td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            className="h-8"
                            disabled={loadingReport}
                            onClick={() => handleSelectReport(report.id)}
                          >
                            {loadingReport && selected?.id === report.id
                              ? "Loading…"
                              : "Open trials"}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {showLlmPicker ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-gray-950/30 px-4 pt-24 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-lg border border-gray-200 bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-gray-950">Choose LLM</h2>
                <p className="mt-1 text-sm text-gray-500">
                  Project is inherited from this page. Pick an integration for generation + scoring.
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
                    ? "border-[#1F4B4A] bg-[#1F4B4A]/5"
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
                  <Check className="h-4 w-4 text-[#1F4B4A]" />
                ) : null}
              </button>

              {integrations.map((integration) => {
                const isSelected = form.integrationId === integration.id;
                return (
                  <button
                    key={integration.id}
                    type="button"
                    className={`flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-left text-sm transition ${
                      isSelected
                        ? "border-[#1F4B4A] bg-[#1F4B4A]/5"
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
                      src={PROVIDER_LOGOS[integration.provider] ?? "/providers/compatible.svg"}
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
                    {isSelected ? <Check className="h-4 w-4 text-[#1F4B4A]" /> : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
