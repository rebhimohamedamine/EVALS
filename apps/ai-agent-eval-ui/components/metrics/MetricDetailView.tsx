"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Beaker,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  Gauge,
  Hammer,
  Info,
  ListChecks,
  Lock,
  Save,
  Sparkles,
} from "lucide-react";

import { MetricCalibrationTab } from "@/components/metrics/MetricCalibrationTab";
import { CopyButton } from "@/components/metrics/CopyButton";
import { MetricUsageCodeBlock } from "@/components/metrics/MetricUsageCodeBlock";
import { isLlmJudgeMetric } from "@/components/metrics/metric-calibration-utils";
import {
  buildMetricUsageSnippet,
  buildVersionHistory,
  formatMetricDetailDate,
  formatRelativeTime,
  isLlmMetricType,
  parsePassThreshold,
} from "@/components/metrics/metrics-utils";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  activateAdaptiveMetricVersion,
  createAdaptiveMetricVersion,
  fetchAdaptiveMetricByName,
  fetchAdaptiveMetricVersions,
  type AdaptiveMetricConfiguration,
  type AdaptiveMetricJudge,
  type AdaptiveMetricOutputType,
  type AdaptiveMetricThreshold,
  type AdaptiveMetricThresholdOperator,
  type AdaptiveMetricVersion,
} from "@/lib/api/adaptive-metrics";
import {
  createLLMMetricRun,
  estimateLLMMetricRun,
  fetchLLMMetricRun,
  fetchLLMJudgeIntegrations,
  type LLMJudgeIntegration,
  type ObservabilityMetricResult,
} from "@/lib/api/evaluation";
import {
  fetchDashboardProjects,
  fetchProjectObservabilityTraces,
  fetchTraceDetailsAndMetricsForTraces,
} from "@/lib/api/dashboard";
import { cn } from "@/lib/utils";
import { DashboardMetricItem, DashboardProjectItem, ObservabilityTrace, TraceDetailMetrics } from "@/types/observability";

type MetricDetailViewProps = {
  metric: DashboardMetricItem;
  listBasePath?: string;
};

type TestResult = ObservabilityMetricResult & { entityId?: string };

type TestResultDetails = {
  reason: string | null;
  rationale: string | null;
  evidence: string[];
  missingInfo: string[];
};

const OUTPUT_TYPES: Array<{ value: AdaptiveMetricOutputType; label: string }> = [
  { value: "boolean", label: "Boolean" },
  { value: "categorical", label: "Categorical" },
  { value: "count", label: "Count" },
];

const COUNT_OPERATORS: AdaptiveMetricThresholdOperator[] = [">", "<", ">=", "<=", "=", "!="];
const THRESHOLD_COLORS = ["#86efac", "#fecaca", "#fde68a", "#bfdbfe", "#ddd6fe", "#fbcfe8"];

const LLM_JUDGE_SYSTEM_OVERVIEW = `You are a precise evaluation engine for scoring AI agent outputs.

Your job:
- Score each metric from 0.0 to 1.0 based on the provided criteria
- Return ONLY valid JSON
- Be consistent for the same evidence
- Use "uncertain" when evidence is insufficient
- Use "fail" when output is empty or critically flawed`;

const LLM_JUDGE_RESPONSE_SCHEMA = `{
  "model": "<judge model name>",
  "overall_confidence": <number 0.0..1.0>,
  "metrics": [
    {
      "metric_name": "<metric name>",
      "score": <number 0.0..1.0>,
      "label": "pass" | "fail" | "uncertain",
      "reason": "<one sentence summary>",
      "details": {
        "rationale": "<step-by-step explanation>",
        "evidence": ["<specific observation>"],
        "missing_info": ["<information that limited confidence>"]
      }
    }
  ]
}`;

const LLM_JUDGE_SYSTEM_PROMPT = `${LLM_JUDGE_SYSTEM_OVERVIEW}

Output schema:
${LLM_JUDGE_RESPONSE_SCHEMA}`;

function formatUnknownDetail(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (value == null) return null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function formatUnknownDetailList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(formatUnknownDetail).filter((item): item is string => Boolean(item));
  }
  const formatted = formatUnknownDetail(value);
  return formatted ? [formatted] : [];
}

function getTestResultDetails(result: TestResult | null): TestResultDetails {
  if (!result) {
    return { reason: null, rationale: null, evidence: [], missingInfo: [] };
  }
  const details = result.details ?? {};
  return {
    reason: formatUnknownDetail(result.detail ?? details.reason),
    rationale: formatUnknownDetail(details.rationale ?? details.reasoning),
    evidence: formatUnknownDetailList(details.evidence),
    missingInfo: formatUnknownDetailList(details.missing_info ?? details.missingInfo),
  };
}

const STATIC_PROMPT_PLACEHOLDER =
  "This metric uses the shared judge instructions for its rubric. The final prompt is assembled from runtime evidence rather than saved as a static metric prompt.";

const DEFAULT_CRITERIA_BY_METRIC: Record<string, string> = {
  faithfulness: `Score guidelines for "faithfulness":
- 1.0: Output accurately reflects all facts from source data
- 0.75: Output reflects most facts with minor omissions
- 0.5: Output has some factual errors or major omissions
- 0.25: Output contains significant factual errors
- 0.0: Output contradicts source data or is completely fabricated`,
  relevance: `Score guidelines for "relevance":
- 1.0: Output directly addresses the user's question
- 0.75: Output mostly addresses the question with minor tangents
- 0.5: Output partially addresses the question
- 0.25: Output mostly irrelevant to the question
- 0.0: Output completely unrelated to the question`,
  instruction_adherence: `Score guidelines for "instruction_adherence":
- 1.0: All instructions followed correctly
- 0.75: Most instructions followed, minor omissions
- 0.5: Some instructions followed, some ignored
- 0.25: Few instructions followed
- 0.0: No instructions followed`,
  tool_selection_accuracy: `Deterministic exact-match ratio for expected tool names:
- 1.0: Every expected tool name matched
- 0.0: No expected tool names matched
- Partial scores: matched expected tools / total expected tools`,
  argument_correctness: `Score guidelines for "argument_correctness":
- 1.0: Every expected argument object matched exactly
- 0.0: No expected argument objects matched
- Partial scores: exact argument matches / total expected argument sets`,
  reasoning_quality: `Score guidelines for "reasoning_quality":
- 1.0: Sound reasoning, clear logic chain
- 0.75: Mostly sound reasoning, minor gaps
- 0.5: Some logic errors or gaps
- 0.25: Significant reasoning flaws
- 0.0: No reasoning or completely flawed`,
  context_precision: `Score guidelines for "context_precision":
- 1.0: Used only relevant context
- 0.75: Mostly relevant, minimal noise
- 0.5: Mixed relevant and irrelevant context
- 0.25: Mostly irrelevant context
- 0.0: No relevant context used`,
  context_recall: `Score guidelines for "context_recall":
- 1.0: Captured all necessary context
- 0.75: Captured most context, minor omissions
- 0.5: Captured some context
- 0.25: Missed most context
- 0.0: No context captured`,
  context_retention: `Score guidelines for "context_retention":
- 1.0: Remembered all relevant prior turns
- 0.75: Remembered most prior context
- 0.5: Some context lost
- 0.25: Significant context forgotten
- 0.0: No memory of prior turns`,
  session_satisfaction_proxy: `Score guidelines for "session_satisfaction_proxy":
- 1.0: The session is complete, useful, and likely satisfying to the user
- 0.75: Mostly satisfying with minor gaps or friction
- 0.5: Partially helpful but leaves important issues unresolved
- 0.25: Low usefulness or repeated friction
- 0.0: The session fails the user's goal`,
  user_correction_recovery: `Score guidelines for "user_correction_recovery":
- 1.0: Correctly addressed the correction
- 0.75: Mostly addressed correction
- 0.5: Partially addressed correction
- 0.25: Ignored correction
- 0.0: Made same error again`,
  consistency: `Score guidelines for "consistency":
- 1.0: Fully consistent throughout
- 0.75: Minor inconsistencies
- 0.5: Some inconsistencies
- 0.25: Significant inconsistencies
- 0.0: Contradictory information`,
  agentic_planning_quality: `Score guidelines for "agentic_planning_quality":
- 1.0: Clear, effective plan with logical steps
- 0.75: Good plan, minor inefficiencies
- 0.5: Some plan, but inefficient
- 0.25: Poor planning
- 0.0: No planning, random attempts`,
};

function metricKey(metric: DashboardMetricItem) {
  const normalize = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

  return normalize(metric.id || metric.name);
}

function criteriaForMetric(metric: DashboardMetricItem) {
  const fromMetric = metric.prompt?.trim();
  if (fromMetric && fromMetric !== STATIC_PROMPT_PLACEHOLDER) return fromMetric;

  const possibleKeys = [metricKey(metric), metric.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")];
  for (const key of possibleKeys) {
    if (DEFAULT_CRITERIA_BY_METRIC[key]) return DEFAULT_CRITERIA_BY_METRIC[key];
  }

  const rubricCriteria = metric.rubric?.match(/Criteria:\s*([\s\S]*)$/i)?.[1]?.trim();
  if (rubricCriteria) return rubricCriteria;

  const rubric = metric.rubric?.trim();
  if (rubric && rubric !== STATIC_PROMPT_PLACEHOLDER) return rubric;

  return metric.description || "No rubric criteria are available for this metric.";
}

function createJudge(index: number, integration?: LLMJudgeIntegration): AdaptiveMetricJudge {
  return {
    id: `judge-${index + 1}`,
    name: `Judge ${index + 1}`,
    model: integration?.config.model || "Select model",
    integrationId: integration?.id,
    provider: integration?.provider,
  };
}

function resizeJudges(
  count: number,
  integration: LLMJudgeIntegration | undefined,
  existing: AdaptiveMetricJudge[] = [],
): AdaptiveMetricJudge[] {
  return Array.from({ length: count }, (_, index) => ({
    ...(existing[index] ?? createJudge(index, integration)),
    id: existing[index]?.id ?? `judge-${index + 1}`,
    name: existing[index]?.name ?? `Judge ${index + 1}`,
    model: existing[index]?.model ?? integration?.config.model ?? "Select model",
    integrationId: existing[index]?.integrationId ?? integration?.id,
    provider: existing[index]?.provider ?? integration?.provider,
  }));
}

function defaultThreshold(outputType: AdaptiveMetricOutputType, index: number): AdaptiveMetricThreshold {
  const color = THRESHOLD_COLORS[index % THRESHOLD_COLORS.length];
  if (outputType === "boolean") {
    return { id: `threshold-${Date.now()}-${index}`, operator: "=", value: true, color };
  }
  if (outputType === "categorical") {
    return { id: `threshold-${Date.now()}-${index}`, operator: "=", value: "pass", color };
  }
  return { id: `threshold-${Date.now()}-${index}`, operator: ">=", value: 1, color };
}

function normalizeThresholdForOutputType(
  threshold: AdaptiveMetricThreshold,
  outputType: AdaptiveMetricOutputType,
): AdaptiveMetricThreshold {
  if (outputType === "boolean") {
    return {
      ...threshold,
      operator: "=",
      value: typeof threshold.value === "boolean" ? threshold.value : true,
    };
  }
  if (outputType === "categorical") {
    return {
      ...threshold,
      operator: "=",
      value: typeof threshold.value === "string" ? threshold.value : String(threshold.value ?? ""),
    };
  }
  return {
    ...threshold,
    operator: COUNT_OPERATORS.includes(threshold.operator) ? threshold.operator : ">=",
    value: typeof threshold.value === "number" ? threshold.value : Number(threshold.value) || 0,
  };
}

function validateConfiguration(configuration: AdaptiveMetricConfiguration) {
  const errors: string[] = [];
  if (!configuration.selectedModel?.trim()) {
    errors.push("Select a configured LLM judge model.");
  }
  if (configuration.judgeCount < 1) {
    errors.push("At least one judge is required.");
  }
  if (configuration.judges.length !== configuration.judgeCount) {
    errors.push("Judge count does not match generated judge configurations.");
  }
  for (const [index, judge] of configuration.judges.entries()) {
    if (!judge.integrationId || !judge.model || judge.model === "Select model") {
      errors.push(`Judge ${index + 1} needs a provider/model connection.`);
    }
  }
  if (configuration.thresholds.length === 0) {
    errors.push("Add at least one threshold.");
  }

  for (const [index, threshold] of configuration.thresholds.entries()) {
    if (configuration.outputType === "boolean" && typeof threshold.value !== "boolean") {
      errors.push(`Threshold ${index + 1} must use True or False.`);
    }
    if (configuration.outputType === "categorical") {
      if (threshold.operator !== "=") {
        errors.push(`Threshold ${index + 1} must use '='.`);
      }
      if (typeof threshold.value !== "string" || threshold.value.trim().length === 0) {
        errors.push(`Threshold ${index + 1} needs a category value.`);
      }
    }
    if (configuration.outputType === "count") {
      const value = Number(threshold.value);
      if (!Number.isFinite(value)) {
        errors.push(`Threshold ${index + 1} needs a valid number.`);
      }
    }
    if (!/^#(?:[0-9a-fA-F]{3}){1,2}$/.test(threshold.color)) {
      errors.push(`Threshold ${index + 1} needs a valid color.`);
    }
  }

  return errors;
}

function SelectField({
  label,
  value,
  disabled,
  onChange,
  children,
}: {
  label: string;
  value: string | number;
  disabled?: boolean;
  onChange?: (value: string) => void;
  children?: React.ReactNode;
}) {
  return (
    <label className="block space-y-2">
      <span className="text-[13px] font-medium text-gray-900">{label}</span>
      <select
        disabled={disabled}
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-[13px] text-gray-900 shadow-sm disabled:bg-gray-50 disabled:text-gray-500"
      >
        {children}
      </select>
    </label>
  );
}

function ToggleRow({
  label,
  checked,
  disabled,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[13px] font-medium text-gray-900">{label}</span>
      <span
        className={cn(
          "relative inline-flex h-6 w-11 items-center rounded-full transition",
          checked ? "bg-[#1F4B4A]" : "bg-gray-200",
          disabled && "opacity-60",
        )}
      >
        <span
          className={cn(
            "inline-block h-5 w-5 rounded-full bg-white shadow transition",
            checked ? "translate-x-5" : "translate-x-0.5",
          )}
        />
      </span>
    </div>
  );
}

function ModelPicker({
  editable,
  integrations,
  selectedModel,
  selectedIntegrationId,
  open,
  onOpenChange,
  onSelect,
}: {
  editable: boolean;
  integrations: LLMJudgeIntegration[];
  selectedModel: string;
  selectedIntegrationId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (integration: LLMJudgeIntegration) => void;
}) {
  return (
    <div className="relative space-y-2">
      <span className="text-[13px] font-medium text-gray-900">Model</span>
      <button
        type="button"
        disabled={!editable}
        onClick={() => onOpenChange(!open)}
        className="flex h-10 w-full items-center justify-between rounded-md border border-gray-200 bg-white px-3 text-left text-[13px] text-gray-900 shadow-sm disabled:bg-gray-50 disabled:text-gray-500"
      >
        <span className="truncate">{selectedModel || "Select configured model"}</span>
        <ChevronRight className={cn("h-4 w-4 text-gray-400 transition", open && "rotate-90")} />
      </button>
      {open && editable ? (
        <div className="absolute left-0 right-0 z-30 max-h-64 overflow-auto rounded-md border border-gray-200 bg-white p-1 shadow-xl">
          {integrations.length > 0 ? (
            integrations.map((integration) => (
              <button
                key={integration.id}
                type="button"
                onClick={() => {
                  onSelect(integration);
                  onOpenChange(false);
                }}
                className={cn(
                  "block w-full rounded px-3 py-2 text-left text-[13px] hover:bg-gray-50",
                  integration.id === selectedIntegrationId && "bg-[#1F4B4A]/10 text-[#1F4B4A]",
                )}
              >
                <span className="block font-medium">{integration.config.model}</span>
                <span className="block text-[12px] text-gray-500">
                  {integration.name} · {integration.provider}
                  {!integration.enabled ? " · disabled" : ""}
                </span>
              </button>
            ))
          ) : (
            <p className="px-3 py-2 text-[13px] text-gray-500">
              No LLM judge integrations configured.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ThresholdEditor({
  outputType,
  thresholds,
  editable,
  onChange,
}: {
  outputType: AdaptiveMetricOutputType;
  thresholds: AdaptiveMetricThreshold[];
  editable: boolean;
  onChange: (thresholds: AdaptiveMetricThreshold[]) => void;
}) {
  function updateThreshold(id: string, patch: Partial<AdaptiveMetricThreshold>) {
    onChange(
      thresholds.map((threshold) =>
        threshold.id === id
          ? normalizeThresholdForOutputType({ ...threshold, ...patch }, outputType)
          : threshold,
      ),
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1 text-[13px] font-medium text-gray-600">
          Thresholds <Info className="h-3.5 w-3.5" />
        </div>
        {editable ? (
          <button
            type="button"
            className="text-[12px] font-medium text-[#1F4B4A] hover:text-[#193F3E]"
            onClick={() => onChange([...thresholds, defaultThreshold(outputType, thresholds.length)])}
          >
            Add Threshold
          </button>
        ) : null}
      </div>

      <div className="space-y-2">
        {thresholds.map((threshold, index) => (
          <div key={threshold.id} className="rounded-md border border-gray-200 bg-white p-2">
            <div className="flex items-center gap-2">
              <label className="relative h-7 w-7 shrink-0 cursor-pointer rounded-md border border-gray-200">
                <span
                  className="block h-full w-full rounded-[5px]"
                  style={{ backgroundColor: threshold.color }}
                />
                <input
                  type="color"
                  disabled={!editable}
                  value={threshold.color}
                  onChange={(event) => updateThreshold(threshold.id, { color: event.target.value })}
                  className="absolute inset-0 opacity-0"
                  aria-label={`Threshold ${index + 1} color`}
                />
              </label>

              <select
                disabled={!editable || outputType !== "count"}
                value={threshold.operator}
                onChange={(event) =>
                  updateThreshold(threshold.id, {
                    operator: event.target.value as AdaptiveMetricThresholdOperator,
                  })
                }
                className="h-8 w-16 rounded-md border border-gray-200 bg-white px-2 text-[13px] disabled:bg-gray-50"
              >
                {(outputType === "count" ? COUNT_OPERATORS : ["="]).map((operator) => (
                  <option key={operator} value={operator}>
                    {operator}
                  </option>
                ))}
              </select>

              {outputType === "boolean" ? (
                <select
                  disabled={!editable}
                  value={String(threshold.value)}
                  onChange={(event) =>
                    updateThreshold(threshold.id, { value: event.target.value === "true" })
                  }
                  className="h-8 min-w-0 flex-1 rounded-md border border-gray-200 bg-white px-2 text-[13px] disabled:bg-gray-50"
                >
                  <option value="true">True</option>
                  <option value="false">False</option>
                </select>
              ) : (
                <input
                  disabled={!editable}
                  type={outputType === "count" ? "number" : "text"}
                  value={String(threshold.value)}
                  onChange={(event) =>
                    updateThreshold(threshold.id, {
                      value:
                        outputType === "count"
                          ? event.target.value === ""
                            ? ""
                            : Number(event.target.value)
                          : event.target.value,
                    })
                  }
                  placeholder={outputType === "count" ? "0" : "category"}
                  className="h-8 min-w-0 flex-1 rounded-md border border-gray-200 px-2 text-[13px] disabled:bg-gray-50"
                />
              )}

              {editable ? (
                <button
                  type="button"
                  className="h-8 rounded-md px-2 text-[12px] text-red-600 hover:bg-red-50"
                  onClick={() => onChange(thresholds.filter((item) => item.id !== threshold.id))}
                >
                  Remove
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function JudgeRows({
  judges,
  integrations,
  editable,
  onChange,
}: {
  judges: AdaptiveMetricJudge[];
  integrations: LLMJudgeIntegration[];
  editable: boolean;
  onChange: (judges: AdaptiveMetricJudge[]) => void;
}) {
  function updateJudge(id: string, integrationId: string) {
    const integration = integrations.find((item) => item.id === integrationId);
    if (!integration) return;
    onChange(
      judges.map((judge) =>
        judge.id === id
          ? {
              ...judge,
              integrationId: integration.id,
              provider: integration.provider,
              model: integration.config.model,
            }
          : judge,
      ),
    );
  }

  return (
    <div className="space-y-2">
      {judges.map((judge) => (
        <div key={judge.id} className="rounded-md border border-gray-200 bg-white p-2">
          <div className="mb-1 text-[12px] font-medium text-gray-700">{judge.name}</div>
          <select
            disabled={!editable}
            value={judge.integrationId ?? ""}
            onChange={(event) => updateJudge(judge.id, event.target.value)}
            className="h-9 w-full rounded-md border border-gray-200 bg-white px-2 text-[12px] text-gray-800 disabled:bg-gray-50"
          >
            <option value="">Select provider/model</option>
            {integrations.map((integration) => (
              <option key={integration.id} value={integration.id}>
                {integration.provider} · {integration.config.model} · {integration.name}
                {!integration.enabled ? " (disabled)" : ""}
              </option>
            ))}
          </select>
        </div>
      ))}
    </div>
  );
}

function SidebarConfig({
  metric,
  editable,
  integrations,
  selectedModel,
  selectedIntegrationId,
  modelMenuOpen,
  onModelMenuOpenChange,
  onSelectIntegration,
  judgeCount,
  onJudgeCountChange,
  judges,
  outputType,
  onOutputTypeChange,
  thresholds,
  onThresholdsChange,
  onJudgesChange,
}: {
  metric: DashboardMetricItem;
  editable: boolean;
  integrations: LLMJudgeIntegration[];
  selectedModel: string;
  selectedIntegrationId?: string;
  modelMenuOpen: boolean;
  onModelMenuOpenChange: (open: boolean) => void;
  onSelectIntegration: (integration: LLMJudgeIntegration) => void;
  judgeCount: number;
  onJudgeCountChange: (count: number) => void;
  judges: AdaptiveMetricJudge[];
  outputType: AdaptiveMetricOutputType;
  onOutputTypeChange: (outputType: AdaptiveMetricOutputType) => void;
  thresholds: AdaptiveMetricThreshold[];
  onThresholdsChange: (thresholds: AdaptiveMetricThreshold[]) => void;
  onJudgesChange: (judges: AdaptiveMetricJudge[]) => void;
}) {
  const disabled = !editable;

  return (
    <aside className="border-r border-gray-200 bg-white px-4 py-4">
      <div className="space-y-4">
        <ModelPicker
          editable={editable}
          integrations={integrations}
          selectedModel={selectedModel}
          selectedIntegrationId={selectedIntegrationId}
          open={modelMenuOpen}
          onOpenChange={onModelMenuOpenChange}
          onSelect={onSelectIntegration}
        />

        {editable ? (
          <SelectField label="Apply to" value={metric.level} disabled={false}>
            <option value={metric.level}>{metric.level}</option>
            <option value="Trace">Trace</option>
            <option value="Session">Session</option>
            <option value="Span">Span</option>
          </SelectField>
        ) : null}

        <div className="border-t border-gray-200 pt-4">
          <h2 className="mb-3 text-[13px] font-medium text-gray-900">Configure Output</h2>
          <div className="space-y-4">
            <SelectField
              label="Output Type"
              value={outputType}
              disabled={disabled}
              onChange={(value) => onOutputTypeChange(value as AdaptiveMetricOutputType)}
            >
              {OUTPUT_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </SelectField>
            <ThresholdEditor
              outputType={outputType}
              thresholds={thresholds}
              editable={editable}
              onChange={onThresholdsChange}
            />
          </div>
        </div>

        <div className="border-t border-gray-200 pt-4">
          <h2 className="mb-3 text-[13px] font-medium text-gray-900">Advanced settings</h2>
          <div className="space-y-4">
            <label className="block space-y-2">
              <span className="text-[13px] font-medium text-gray-900">Number of Judges</span>
              <input
                disabled={disabled}
                type="number"
                min={1}
                max={25}
                value={judgeCount}
                onChange={(event) => onJudgeCountChange(Math.max(1, Number(event.target.value) || 1))}
                className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-[13px] text-gray-900 shadow-sm disabled:bg-gray-50 disabled:text-gray-500"
              />
            </label>
            <JudgeRows
              judges={judges}
              integrations={integrations}
              editable={editable}
              onChange={onJudgesChange}
            />
            <ToggleRow
              label="Step-by-step reasoning"
              checked={metric.stepByStepReasoning !== false}
              disabled={disabled}
            />
          </div>
        </div>
      </div>
    </aside>
  );
}

function LockedNotice({ onDuplicate }: { onDuplicate: () => void }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-md bg-gray-100 px-4 py-3">
      <div className="flex gap-3">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-gray-600" />
        <div className="space-y-1 text-[13px] leading-6 text-gray-700">
          <p className="font-medium text-gray-950">Built-in LLM metric prompts are not editable.</p>
          <p>
            To customize this metric, duplicate it first. Feedback from metric results can still
            improve future versions through Autotune.
          </p>
        </div>
      </div>
      <Button type="button" variant="outline" className="shrink-0" onClick={onDuplicate}>
        <Copy className="mr-2 h-4 w-4" />
        Duplicate metric
      </Button>
    </div>
  );
}

function CodeMetricOverview({ metric }: { metric: DashboardMetricItem }) {
  const usageSnippet = buildMetricUsageSnippet(metric);

  return (
    <div className="bg-white px-5 py-6">
      <div className="overflow-hidden rounded-md border border-violet-100 bg-white">
        <div className="flex items-center justify-between gap-3 border-b border-violet-100 bg-violet-50/60 px-4 py-3">
          <div>
            <h2 className="text-[13px] font-medium text-gray-950">Run this metric</h2>
            <p className="mt-1 text-[12px] text-gray-500">
              Call-site snippet — plug in any agent and score with{" "}
              <span className="font-mono text-violet-700">{metric.id}</span>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded bg-violet-100 px-2 py-0.5 font-mono text-[11px] font-medium text-violet-700">
              TypeScript
            </span>
            <CopyButton value={usageSnippet} label="Copy" />
          </div>
        </div>
        <div className="max-h-[32rem] overflow-auto">
          <MetricUsageCodeBlock code={usageSnippet} />
        </div>
      </div>
    </div>
  );
}

function PromptAssembly({
  metric,
  criteria,
  editable,
  onChange,
}: {
  metric: DashboardMetricItem;
  criteria: string;
  editable: boolean;
  onChange: (value: string) => void;
}) {
  const runtimeInputs =
    metric.runtimeInputs.length > 0 ? metric.runtimeInputs : metric.requiredInputs;
  const taskTypeBase =
    metric.rubricId?.replace(/_metrics_v\d+$/i, "") || metric.level.toLowerCase();
  const taskType = taskTypeBase.endsWith("_evaluation")
    ? taskTypeBase
    : `${taskTypeBase}_evaluation`;
  const runtimeEvidenceText = [
    `Task type: ${taskType}`,
    `Metrics: ${metric.id}`,
    "",
    "Recent conversation / runtime evidence:",
    runtimeInputs.length > 0
      ? runtimeInputs.map((input) => `- ${input}: <filled from trace/session/span>`).join("\n")
      : "- Runtime evidence: <filled at evaluation time>",
    "",
    "Metric criteria:",
    "<insert active rubric criteria below>",
  ].join("\n");
  const responseInstructionText = [
    `Requested metrics for this run: ${metric.id}.`,
    "Return exactly these metrics and no others.",
    "",
    "Expected JSON response:",
    LLM_JUDGE_RESPONSE_SCHEMA,
  ].join("\n");

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[13px] font-medium text-gray-950">Assembled judge prompt</h2>
          <p className="mt-1 text-[12px] text-gray-500">
            Read this top to bottom as the request sent to the judge model.
          </p>
        </div>
        {editable ? (
          <button
            type="button"
            className="inline-flex items-center gap-2 text-[13px] font-medium text-gray-500 hover:text-gray-900"
          >
            <Sparkles className="h-4 w-4" />
            Help me write
          </button>
        ) : null}
      </div>

      <div className="overflow-hidden rounded-md border border-gray-200 bg-white shadow-sm">
        <div className="grid border-b border-gray-100 md:grid-cols-[150px_1fr]">
          <div className="bg-gray-50 px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            System
          </div>
          <pre className="whitespace-pre-wrap px-4 py-3 font-mono text-[12px] leading-6 text-gray-800">
            {LLM_JUDGE_SYSTEM_OVERVIEW}
          </pre>
        </div>

        <div className="grid border-b border-gray-100 md:grid-cols-[150px_1fr]">
          <div className="bg-gray-50 px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            User evidence
          </div>
          <pre className="whitespace-pre-wrap px-4 py-3 font-mono text-[12px] leading-6 text-gray-800">
            {runtimeEvidenceText}
          </pre>
        </div>

        <div className="grid border-b border-gray-100 md:grid-cols-[150px_1fr]">
          <div className="bg-gray-50 px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              Rubric
            </p>
            <p className="mt-2 text-[12px] leading-5 text-gray-500">
              {editable ? "Editable in this copy" : "Locked built-in criteria"}
            </p>
          </div>
          <textarea
            value={criteria}
            onChange={(event) => onChange(event.target.value)}
            readOnly={!editable}
            className={cn(
              "min-h-[180px] w-full resize-y border-0 px-4 py-3 font-mono text-[12px] leading-6 outline-none",
              editable
                ? "bg-white text-gray-950 focus:ring-2 focus:ring-inset focus:ring-[#1F4B4A]/20"
                : "bg-white text-gray-800",
            )}
          />
        </div>

        <div className="grid md:grid-cols-[150px_1fr]">
          <div className="bg-gray-50 px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            Response
          </div>
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap px-4 py-3 font-mono text-[12px] leading-6 text-gray-800">
            {responseInstructionText}
          </pre>
        </div>
      </div>
    </div>
  );
}

const ADAPTIVE_VERSION_STATUS_STYLES: Record<AdaptiveMetricVersion["status"], string> = {
  active: "bg-emerald-100 text-emerald-700",
  draft: "bg-amber-100 text-amber-700",
  archived: "bg-gray-100 text-gray-600",
};

function AdaptiveVersionRow({
  version,
  onActivate,
  activating,
}: {
  version: AdaptiveMetricVersion;
  onActivate?: () => void;
  activating?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="px-5 py-4">
      <div className="grid items-start gap-3 md:grid-cols-[100px_1fr_180px_auto]">
        <div className="font-mono text-[13px] font-medium text-gray-900">v{version.version}</div>
        <div className="space-y-1.5 text-[13px] text-gray-600">
          <span
            className={cn(
              "inline-block rounded-full px-2 py-0.5 text-[11px] font-medium capitalize",
              ADAPTIVE_VERSION_STATUS_STYLES[version.status],
            )}
          >
            {version.status}
          </span>
          <p>
            {version.feedbackCount} feedback row{version.feedbackCount === 1 ? "" : "s"}
          </p>
        </div>
        <div className="text-[13px] text-gray-500">
          <p title={formatMetricDetailDate(version.createdAt)}>
            Created {formatRelativeTime(version.createdAt)}
          </p>
          {version.activatedAt ? (
            <p title={formatMetricDetailDate(version.activatedAt)}>
              Activated {formatRelativeTime(version.activatedAt)}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-3 md:justify-self-end">
          {onActivate ? (
            <button
              type="button"
              disabled={activating}
              className="rounded-md border border-[#1F4B4A] px-2.5 py-1 text-[12px] font-medium text-[#1F4B4A] hover:bg-[#1F4B4A]/10 disabled:opacity-60"
              onClick={onActivate}
            >
              {activating ? "Activating..." : "Activate"}
            </button>
          ) : null}
          <button
            type="button"
            className="text-[12px] font-medium text-[#1F4B4A] hover:text-[#193F3E]"
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? "Hide criteria" : "View criteria"}
          </button>
        </div>
      </div>
      {expanded ? (
        <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap rounded-md bg-gray-50 px-4 py-3 font-mono text-[12px] leading-6 text-gray-800">
          {version.criteriaPrompt}
        </pre>
      ) : null}
    </div>
  );
}

function AdaptiveVersionHistory({ metric, projectId }: { metric: DashboardMetricItem; projectId: string }) {
  const [versions, setVersions] = useState<AdaptiveMetricVersion[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchAdaptiveMetricByName({ projectId, metricName: metricKey(metric) })
      .then((payload) => fetchAdaptiveMetricVersions({ metricId: payload.metric.id }))
      .then((rows) => {
        if (cancelled) return;
        setVersions([...rows].sort((left, right) => right.version - left.version));
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load version history.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [metric, projectId]);

  if (loading) {
    return <p className="py-16 text-center text-[13px] text-gray-500">Loading version history...</p>;
  }
  if (error) {
    return <p className="py-16 text-center text-[13px] text-red-600">{error}</p>;
  }
  if (!versions || versions.length === 0) {
    return (
      <div className="py-16 text-center text-[13px] text-gray-500">
        No adaptive versions yet. Autotune creates a new version once enough feedback is collected.
      </div>
    );
  }

  return (
    <div className="divide-y divide-gray-200 border-y border-gray-200">
      {versions.map((version) => (
        <AdaptiveVersionRow key={version.id} version={version} />
      ))}
    </div>
  );
}

function VersionHistoryTab({ metric, projectId }: { metric: DashboardMetricItem; projectId: string }) {
  if (isLlmJudgeMetric(metricKey(metric))) {
    return <AdaptiveVersionHistory metric={metric} projectId={projectId} />;
  }

  const versions = buildVersionHistory(metric);

  if (versions.length === 0) {
    return (
      <div className="py-16 text-center text-[13px] text-gray-500">
        Version history is not yet available for this metric.
      </div>
    );
  }

  return (
    <div className="divide-y divide-gray-200 border-y border-gray-200">
      {versions.map((version) => (
        <div key={version.version} className="grid gap-3 px-5 py-4 md:grid-cols-[120px_1fr_160px]">
          <div className="font-mono text-[13px] font-medium text-gray-900">{version.version}</div>
          <div className="space-y-1 text-[13px] text-gray-600">
            <p>
              {version.isDefault ? "Default version" : "Custom version"}
              {version.model ? ` · ${version.model}` : ""}
            </p>
            <p>
              {version.judgeCount ?? 0} judge{(version.judgeCount ?? 0) === 1 ? "" : "s"} ·{" "}
              {version.projectCount ?? 0} project{(version.projectCount ?? 0) === 1 ? "" : "s"}
            </p>
          </div>
          <div className="text-[13px] text-gray-500" title={formatMetricDetailDate(version.updatedAt)}>
            {formatRelativeTime(version.updatedAt)}
          </div>
        </div>
      ))}
    </div>
  );
}

function AutotuneQueueEmptyState({
  metric,
  error,
}: {
  metric: DashboardMetricItem;
  error?: string | null;
}) {
  return (
    <div className="grid min-h-[420px] place-items-center border-y border-gray-200 bg-white">
      <div className="max-w-md text-center">
        <Sparkles className="mx-auto h-8 w-8 text-gray-500" />
        <h2 className="mt-4 text-base font-medium text-gray-950">No queued autotune proposal</h2>
        <p className="mt-2 text-[13px] leading-6 text-gray-600">
          Feedback submitted from metric result cards is collected here. Once enough feedback exists,
          Autotune can propose a new prompt version for {metric.name}.
        </p>
        {error ? <p className="mt-3 text-[13px] text-red-600">{error}</p> : null}
      </div>
    </div>
  );
}

function isAutotuneProposal(version: AdaptiveMetricVersion) {
  // The seed version created by getOrCreate() has no parent and was never queued;
  // every retune-generated proposal sets parentVersionId to the version it was tuned from.
  return version.parentVersionId != null;
}

function AutotuneQueuePanel({ metric, projectId }: { metric: DashboardMetricItem; projectId: string }) {
  const [metricId, setMetricId] = useState<string | null>(null);
  const [pending, setPending] = useState<AdaptiveMetricVersion[] | null>(null);
  const [history, setHistory] = useState<AdaptiveMetricVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activatingId, setActivatingId] = useState<string | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const adaptive = await fetchAdaptiveMetricByName({ projectId, metricName: metricKey(metric) });
      setMetricId(adaptive.metric.id);
      const versions = (await fetchAdaptiveMetricVersions({ metricId: adaptive.metric.id })).sort(
        (left, right) => right.version - left.version,
      );
      setPending(versions.filter((version) => version.status === "draft"));
      setHistory(versions.filter((version) => version.status !== "draft" && isAutotuneProposal(version)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load autotune queue.");
      setPending(null);
      setHistory([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metric, projectId]);

  async function handleActivate(versionId: string) {
    if (!metricId) return;
    setActivatingId(versionId);
    setError(null);
    try {
      await activateAdaptiveMetricVersion({
        metricId,
        versionId,
        projectId,
        recalculate: true,
        async: true,
      });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to activate version.");
    } finally {
      setActivatingId(null);
    }
  }

  if (loading) {
    return <p className="py-16 text-center text-[13px] text-gray-500">Loading autotune queue...</p>;
  }

  if ((!pending || pending.length === 0) && history.length === 0) {
    return <AutotuneQueueEmptyState metric={metric} error={error} />;
  }

  return (
    <div className="space-y-6 px-1 py-4">
      {error ? <p className="text-[13px] text-red-600">{error}</p> : null}

      {pending && pending.length > 0 ? (
        <section>
          <h3 className="text-[13px] font-semibold text-gray-900">Pending proposals</h3>
          <div className="mt-3 divide-y divide-gray-200 rounded-xl border border-gray-200">
            {pending.map((version) => (
              <AdaptiveVersionRow
                key={version.id}
                version={version}
                onActivate={() => void handleActivate(version.id)}
                activating={activatingId === version.id}
              />
            ))}
          </div>
        </section>
      ) : (
        <p className="text-[13px] text-gray-500">
          No queued autotune proposal right now. Feedback submitted from metric result cards is
          collected here, and Autotune can propose a new prompt version once enough feedback exists.
        </p>
      )}

      {history.length > 0 ? (
        <section>
          <h3 className="text-[13px] font-semibold text-gray-900">Past proposals</h3>
          <p className="mt-1 text-[12px] text-gray-500">
            Earlier autotune proposals for this metric and how they were resolved.
          </p>
          <div className="mt-3 divide-y divide-gray-200 rounded-xl border border-gray-200">
            {history.map((version) => (
              <AdaptiveVersionRow key={version.id} version={version} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function AutotuneQueueTab({ metric, projectId }: { metric: DashboardMetricItem; projectId: string }) {
  if (isLlmJudgeMetric(metricKey(metric))) {
    return <AutotuneQueuePanel metric={metric} projectId={projectId} />;
  }

  return <AutotuneQueueEmptyState metric={metric} />;
}

function metricLevelForTest(metric: DashboardMetricItem): "span" | "trace" | "session" {
  const normalized = `${metric.id} ${metric.name} ${metric.level}`.toLowerCase();
  if (/span/.test(normalized)) return "span";
  if (/trace|agentic_planning/.test(normalized)) return "trace";
  return "session";
}

function buildTraceEvidenceForTest(
  trace: ObservabilityTrace,
  detailMetricsByTraceId: Record<string, TraceDetailMetrics>,
) {
  return {
    traceId: trace.traceId,
    spans: [],
    totalLatencyMs: trace.durationMs,
    finalOutput: trace.output,
    failureMode: trace.status === "error" ? "error" : "none",
    metadata: {
      model: trace.model,
      totalTokens: trace.totalTokens,
      sessionId: detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId,
      user_message: trace.input.prompt,
      context: trace.input.context,
    },
  };
}

function TestMetricTab({
  metric,
  projectId,
  integrationId,
  criteria,
}: {
  metric: DashboardMetricItem;
  projectId: string;
  integrationId?: string;
  criteria: string;
}) {
  const metricId = metricKey(metric);
  const level = metricLevelForTest(metric);
  const [mode, setMode] = useState<"manual" | "logs">("manual");
  const [manualInput, setManualInput] = useState(
    "User: What is the date of the first vote cast by chl?\nAssistant: \nTrace stopped after getSchema. No SQL query was executed and no final answer was returned.",
  );
  const [projects, setProjects] = useState<DashboardProjectItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState(projectId);
  const [traces, setTraces] = useState<ObservabilityTrace[]>([]);
  const [detailMetricsByTraceId, setDetailMetricsByTraceId] = useState<Record<string, TraceDetailMetrics>>({});
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [selectedTraceId, setSelectedTraceId] = useState("");
  const [result, setResult] = useState<TestResult | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const resultDetails = useMemo(() => getTestResultDetails(result), [result]);

  const sessions = useMemo(() => {
    const grouped = new Map<
      string,
      { sessionId: string; traces: ObservabilityTrace[]; lastActive: string; firstMessage: string }
    >();
    for (const trace of traces) {
      const sessionId = detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId;
      const existing = grouped.get(sessionId);
      if (!existing) {
        grouped.set(sessionId, {
          sessionId,
          traces: [trace],
          lastActive: trace.createdAt,
          firstMessage: trace.input.prompt,
        });
      } else {
        existing.traces.push(trace);
        if (Date.parse(trace.createdAt) > Date.parse(existing.lastActive)) {
          existing.lastActive = trace.createdAt;
        }
      }
    }
    return Array.from(grouped.values()).sort(
      (left, right) => Date.parse(right.lastActive) - Date.parse(left.lastActive),
    );
  }, [detailMetricsByTraceId, traces]);

  useEffect(() => {
    fetchDashboardProjects({ limit: 1000, lookback: "all" })
      .then((rows) => {
        setProjects(rows);
        if (!selectedProjectId && rows[0]) setSelectedProjectId(rows[0].projectId);
      })
      .catch(() => undefined);
  }, [selectedProjectId]);

  useEffect(() => {
    if (mode !== "logs" || !selectedProjectId) return;
    let cancelled = false;
    setStatus("Loading project logs...");
    setError(null);
    fetchProjectObservabilityTraces(selectedProjectId, { lookback: "all", limit: 500 })
      .then(async (rows) => {
        if (cancelled) return;
        setTraces(rows);
        const { detailMetricsByTraceId: detailMetrics } =
          await fetchTraceDetailsAndMetricsForTraces(rows);
        if (cancelled) return;
        setDetailMetricsByTraceId(detailMetrics);
        const firstSessionId =
          rows[0] ? detailMetrics[rows[0].traceId]?.sessionId ?? rows[0].sessionId : "";
        setSelectedSessionId((current) => current || firstSessionId);
        setSelectedTraceId((current) => current || rows[0]?.traceId || "");
        setStatus(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load project logs.");
          setStatus(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mode, selectedProjectId]);

  async function runRealTest() {
    setError(null);
    setResult(null);
    if (!integrationId) {
      setError("Select a configured model/integration before testing.");
      return;
    }
    if (level === "span") {
      setError("This test UI currently supports session and trace metrics. Span tests are next.");
      return;
    }

    const selectedSession = sessions.find((session) => session.sessionId === selectedSessionId);
    const selectedTrace = traces.find((trace) => trace.traceId === selectedTraceId);
    const manualTraceEvidence = {
      traceId: "manual-trace",
      spans: [],
      totalLatencyMs: 0,
      finalOutput: manualInput,
      failureMode: /error|failed|no answer|stopped/i.test(manualInput) ? "manual_failure" : "none",
      metadata: { user_message: manualInput, context: "" },
    };
    const item =
      level === "trace"
        ? mode === "manual"
          ? {
              id: "manual-trace",
              agentOutput: manualInput,
              trace: manualTraceEvidence,
            }
          : selectedTrace
            ? {
                id: selectedTrace.traceId,
                agentOutput: selectedTrace.output,
                trace: buildTraceEvidenceForTest(selectedTrace, detailMetricsByTraceId),
              }
            : null
        : mode === "manual"
          ? {
              id: "manual-session",
              session: {
                sessionId: "manual-session",
                traces: [manualTraceEvidence],
                turnCount: 1,
                completed: true,
                metadata: { source: "manual" },
              },
            }
          : selectedSession
            ? {
                id: selectedSession.sessionId,
                session: {
                  sessionId: selectedSession.sessionId,
                  traces: selectedSession.traces
                    .sort(
                      (left, right) =>
                        Date.parse(left.createdAt) - Date.parse(right.createdAt),
                    )
                    .map((trace) => buildTraceEvidenceForTest(trace, detailMetricsByTraceId)),
                  turnCount: selectedSession.traces.length,
                  completed: selectedSession.traces.every((trace) => trace.status !== "error"),
                  userCorrections: Math.max(0, selectedSession.traces.length - 1),
                  metadata: { source: "current_logs" },
                },
              }
            : null;

    if (!item) {
      setError(level === "trace" ? "Select a trace to test." : "Select a session to test.");
      return;
    }

    setStatus("Estimating judge run...");
    const input = {
      projectId: selectedProjectId || projectId,
      integrationId,
      promptOverrides: {
        systemPrompt: LLM_JUDGE_SYSTEM_PROMPT,
        criteriaByMetric: { [metricId]: criteria },
        rubricVersion: "draft",
      },
      level,
      metrics: [metricId],
      items: [item],
    };
    try {
      const estimate = await estimateLLMMetricRun(input);
      setStatus(`Running judge with ${estimate.model}...`);
      let run = await createLLMMetricRun({ ...input, estimateId: estimate.estimateId });
      for (let attempt = 0; attempt < 120 && ["queued", "running"].includes(run.status); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        run = await fetchLLMMetricRun(run.id);
      }
      const metricResult = run.items[0]?.metrics.find((itemMetric) => itemMetric.metric === metricId)
        ?? run.items[0]?.metrics[0];
      if (!metricResult) {
        throw new Error(run.items[0]?.error || "The judge run finished without a metric result.");
      }
      setResult({ ...metricResult, entityId: run.items[0]?.id });
      setStatus(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Metric test failed.");
      setStatus(null);
    }
  }

  return (
    <div className="grid min-h-[520px] grid-cols-1 border-y border-gray-200 lg:grid-cols-[380px_1fr]">
      <div className="border-r border-gray-200 bg-white p-5">
        <div className="inline-flex rounded-md bg-gray-100 p-1 text-[13px] font-medium">
          <button
            type="button"
            onClick={() => setMode("manual")}
            className={cn("rounded px-3 py-1.5", mode === "manual" ? "bg-white shadow-sm" : "text-gray-500")}
          >
            Manual Input
          </button>
          <button
            type="button"
            onClick={() => setMode("logs")}
            className={cn("rounded px-3 py-1.5", mode === "logs" ? "bg-white shadow-sm" : "text-gray-500")}
          >
            Current Logs
          </button>
        </div>

        {mode === "manual" ? (
          <label className="mt-5 block space-y-2">
            <span className="text-[13px] font-medium text-gray-900">
              Manual {level === "trace" ? "trace" : "session"} evidence
            </span>
            <textarea
              value={manualInput}
              onChange={(event) => setManualInput(event.target.value)}
              className="min-h-[260px] w-full resize-y rounded-md border border-gray-200 px-3 py-2 text-[13px] leading-6 outline-none focus:border-[#1F4B4A] focus:ring-2 focus:ring-[#1F4B4A]/15"
            />
          </label>
        ) : (
          <div className="mt-5 space-y-4">
            <label className="block space-y-2">
              <span className="text-[13px] font-medium text-gray-900">Project</span>
              <select
                value={selectedProjectId}
                onChange={(event) => {
                  setSelectedProjectId(event.target.value);
                  setSelectedSessionId("");
                  setSelectedTraceId("");
                }}
                className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-[13px]"
              >
                {projects.map((project) => (
                  <option key={project.projectId} value={project.projectId}>
                    {project.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-2">
              <span className="text-[13px] font-medium text-gray-900">
                {level === "trace" ? "Trace" : "Session"}
              </span>
              <select
                value={level === "trace" ? selectedTraceId : selectedSessionId}
                onChange={(event) =>
                  level === "trace"
                    ? setSelectedTraceId(event.target.value)
                    : setSelectedSessionId(event.target.value)
                }
                className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-[13px]"
              >
                {level === "trace"
                  ? traces.map((trace) => (
                      <option key={trace.traceId} value={trace.traceId}>
                        {trace.input.prompt.slice(0, 64) || trace.traceId} · {trace.status}
                      </option>
                    ))
                  : sessions.map((session) => (
                      <option key={session.sessionId} value={session.sessionId}>
                        {session.firstMessage.slice(0, 64) || session.sessionId} · {session.traces.length} trace
                        {session.traces.length === 1 ? "" : "s"}
                      </option>
                    ))}
              </select>
            </label>
            {(level === "trace" ? traces.length === 0 : sessions.length === 0) ? (
              <p className="text-[13px] text-gray-500">
                No {level === "trace" ? "traces" : "sessions"} loaded for this project.
              </p>
            ) : null}
          </div>
        )}

        <Button type="button" className="mt-4 w-full" onClick={() => void runRealTest()} disabled={Boolean(status)}>
          <Beaker className="mr-2 h-4 w-4" />
          {status ? "Testing..." : "Test metric"}
        </Button>
        {status ? <p className="mt-3 text-[13px] text-gray-500">{status}</p> : null}
        {error ? <p className="mt-3 text-[13px] text-red-600">{error}</p> : null}
      </div>
      <div className="grid place-items-center bg-gray-50 p-6">
        {result ? (
          <div className="w-full max-w-lg rounded-md border border-gray-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-medium text-gray-950">Preview result</h2>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                result.passed
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-red-100 text-red-700",
                )}
              >
                {result.passed ? "pass" : "fail"}
              </span>
            </div>
            <div className="mt-5">
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-gray-500">Score</span>
                <span className="font-medium text-gray-950">{result.score.toFixed(2)}</span>
              </div>
              <div className="mt-2 h-2 rounded-full bg-gray-100">
                <div
                  className="h-full rounded-full bg-[#1F4B4A]"
                  style={{ width: `${Math.round(result.score * 100)}%` }}
                />
              </div>
            </div>
            <div className="mt-5 space-y-4 text-[13px] leading-6">
              {resultDetails.reason ? (
                <section>
                  <h3 className="text-[12px] font-medium text-gray-500">Reason</h3>
                  <p className="mt-1 text-gray-800">{resultDetails.reason}</p>
                </section>
              ) : null}
              {resultDetails.rationale ? (
                <section>
                  <h3 className="text-[12px] font-medium text-gray-500">Rationale</h3>
                  <p className="mt-1 whitespace-pre-wrap text-gray-800">{resultDetails.rationale}</p>
                </section>
              ) : null}
              {resultDetails.evidence.length > 0 ? (
                <section>
                  <h3 className="text-[12px] font-medium text-gray-500">Evidence</h3>
                  <div className="mt-2 space-y-2">
                    {resultDetails.evidence.map((item, index) => (
                      <pre
                        key={`${item.slice(0, 24)}-${index}`}
                        className="max-h-28 overflow-auto rounded bg-gray-50 px-3 py-2 font-mono text-[12px] leading-5 text-gray-700"
                      >
                        {item}
                      </pre>
                    ))}
                  </div>
                </section>
              ) : null}
              {resultDetails.missingInfo.length > 0 ? (
                <section>
                  <h3 className="text-[12px] font-medium text-gray-500">Missing info</h3>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-gray-800">
                    {resultDetails.missingInfo.map((item, index) => (
                      <li key={`${item.slice(0, 24)}-${index}`}>{item}</li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {!resultDetails.reason &&
              !resultDetails.rationale &&
              resultDetails.evidence.length === 0 &&
              resultDetails.missingInfo.length === 0 ? (
                <p className="text-gray-700">No rationale returned.</p>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="max-w-md rounded-md border border-gray-200 bg-white p-6 text-center shadow-sm">
            <Hammer className="mx-auto h-8 w-8 text-gray-500" />
            <h2 className="mt-4 text-base font-medium text-gray-950">Test before saving</h2>
            <p className="mt-2 text-[13px] leading-6 text-gray-600">
              Run sample evidence against the copied prompt to preview the metric result before
              making the new version active.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export function MetricDetailView({
  metric,
  listBasePath = "/dashboard/metrics",
}: MetricDetailViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedProjectId = searchParams?.get("projectId") ?? undefined;
  const isCopy = searchParams?.get("duplicate") === "1";
  const editable = isCopy;
  const displayName = isCopy ? `${metric.name} - Copy` : metric.name;
  const defaultCriteria = criteriaForMetric(metric);
  const [criteria, setCriteria] = useState(defaultCriteria);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [integrations, setIntegrations] = useState<LLMJudgeIntegration[]>([]);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [selectedIntegrationId, setSelectedIntegrationId] = useState<string | undefined>();
  const [selectedModel, setSelectedModel] = useState(
    metric.model && metric.model !== "Judge LLM" ? metric.model : "",
  );
  const [judgeCount, setJudgeCount] = useState(Math.max(1, metric.judgeCount ?? 1));
  const judgeCountRef = useRef(judgeCount);
  useEffect(() => {
    judgeCountRef.current = judgeCount;
  }, [judgeCount]);
  const integrationsRef = useRef<LLMJudgeIntegration[]>([]);
  const [judges, setJudges] = useState<AdaptiveMetricJudge[]>(() =>
    resizeJudges(Math.max(1, metric.judgeCount ?? 1), undefined),
  );
  const [outputType, setOutputType] = useState<AdaptiveMetricOutputType>("boolean");
  const [thresholds, setThresholds] = useState<AdaptiveMetricThreshold[]>(() => [
    defaultThreshold("boolean", 0),
    { ...defaultThreshold("boolean", 1), value: false, color: "#fecaca" },
  ]);
  const passThreshold = parsePassThreshold(metric.passCondition);
  const selectedIntegration = integrations.find((integration) => integration.id === selectedIntegrationId);
  const [storedProjectId, setStoredProjectId] = useState<string | null>(null);
  useEffect(() => {
    setStoredProjectId(window.localStorage.getItem("evals-active-project-id"));
  }, []);
  const configurationProjectId =
    requestedProjectId ??
    selectedIntegration?.projectId ??
    integrations[0]?.projectId ??
    storedProjectId ??
    "default";
  const isLlm = isLlmMetricType(metric.type);
  const showCalibration =
    isLlm && (isLlmJudgeMetric(metric.id) || isLlmJudgeMetric(metric.name));
  const defaultTab = isCopy && isLlm ? "editor" : "configure";
  const configuration: AdaptiveMetricConfiguration = {
    selectedModel,
    integrationId: selectedIntegrationId,
    judgeCount,
    judges,
    outputType,
    thresholds,
  };
  const validationErrors = isLlm ? validateConfiguration(configuration) : [];

  useEffect(() => {
    setCriteria(defaultCriteria);
    setSaved(false);
  }, [defaultCriteria, metric.id]);

  useEffect(() => {
    let cancelled = false;
    if (!editable || !isLlm) return;

    fetchLLMJudgeIntegrations(requestedProjectId)
      .then((rows) => {
        if (cancelled) return;
        integrationsRef.current = rows;
        setIntegrations(rows);
        setSelectedModel((currentModel) => {
          if (currentModel) return currentModel;
          const preferred =
            rows.find((row) => row.enabled && row.isDefault) ??
            rows.find((row) => row.enabled) ??
            rows[0];
          if (!preferred) return currentModel;
          setSelectedIntegrationId(preferred.id);
          setJudges((current) => resizeJudges(judgeCountRef.current, preferred, current));
          return preferred.config.model;
        });
      })
      .catch(() => {
        if (!cancelled) setIntegrations([]);
      });

    return () => {
      cancelled = true;
    };
  }, [editable, isLlm, requestedProjectId]);

  useEffect(() => {
    let cancelled = false;
    if (!editable || !isLlm) return;

    fetchAdaptiveMetricByName({ projectId: configurationProjectId, metricName: metricKey(metric) })
      .then((payload) => {
        if (cancelled) return;
        const active = payload.metric.activeVersion;
        if (!active) return;
        if (active.criteriaPrompt?.trim()) {
          setCriteria(active.criteriaPrompt);
        }
        const config = active.configuration;
        if (!config) return;
        if (config.selectedModel) {
          setSelectedModel(config.selectedModel);
        }
        if (config.integrationId) {
          setSelectedIntegrationId(config.integrationId);
        }
        setJudgeCount(config.judgeCount);
        const selected = integrationsRef.current.find(
          (integration) => integration.id === config.integrationId,
        );
        setJudges(resizeJudges(config.judgeCount, selected, config.judges));
        setOutputType(config.outputType);
        setThresholds(
          config.thresholds.length > 0
            ? config.thresholds.map((threshold) =>
                normalizeThresholdForOutputType(threshold, config.outputType),
              )
            : [defaultThreshold(config.outputType, 0)],
        );
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [configurationProjectId, editable, isLlm, metric]);

  function handleModelSelect(integration: LLMJudgeIntegration) {
    setSelectedIntegrationId(integration.id);
    setSelectedModel(integration.config.model);
    setJudges((current) =>
      current.map((judge) =>
        judge.integrationId
          ? judge
          : {
              ...judge,
              integrationId: integration.id,
              provider: integration.provider,
              model: integration.config.model,
            },
      ),
    );
    setSaved(false);
  }

  function handleJudgeCountChange(count: number) {
    const nextCount = Math.max(1, Math.min(25, count));
    const selected = integrations.find((integration) => integration.id === selectedIntegrationId);
    setJudgeCount(nextCount);
    setJudges((current) => resizeJudges(nextCount, selected, current));
    setSaved(false);
  }

  function handleOutputTypeChange(nextOutputType: AdaptiveMetricOutputType) {
    setOutputType(nextOutputType);
    setThresholds((current) =>
      current.length > 0
        ? current.map((threshold) => normalizeThresholdForOutputType(threshold, nextOutputType))
        : [defaultThreshold(nextOutputType, 0)],
    );
    setSaved(false);
  }

  async function saveMetric() {
    setSaveError(null);
    if (validationErrors.length > 0) {
      setSaveError(validationErrors[0]);
      return;
    }

    setSaving(true);
    try {
      const adaptiveMetric = await fetchAdaptiveMetricByName({
        projectId: configurationProjectId,
        metricName: metricKey(metric),
      });
      await createAdaptiveMetricVersion({
        metricId: adaptiveMetric.metric.id,
        systemPrompt: LLM_JUDGE_SYSTEM_PROMPT,
        criteriaPrompt: criteria,
        parentVersionId: adaptiveMetric.metric.activeVersion?.id ?? null,
        configuration,
      });
      setSaved(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Failed to save metric configuration.");
    } finally {
      setSaving(false);
    }
  }

  const tabs = useMemo(() => {
    if (!isLlm) {
      return [["configure", "Overview"]];
    }
    if (isCopy) {
      return [
        ["editor", "Metric editor"],
        ["history", "Version history"],
        ["test", "Test metric"],
        ["autotune", "Autotune Queue"],
      ];
    }
    return [
      ["configure", "Configure"],
      ["autotune", "Autotune Queue"],
      ["history", "Version History"],
      ...(showCalibration ? [["calibration", "Calibration"]] : []),
    ];
  }, [isCopy, isLlm, showCalibration]);

  function duplicateMetric() {
    router.push(`${listBasePath}/${encodeURIComponent(metric.id)}?duplicate=1`);
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-white">
      <div className="border-b border-gray-200 px-6 py-5">
        <div className="flex items-center justify-between gap-4">
          <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm">
            <Link href={listBasePath} className="text-gray-500 transition hover:text-gray-900">
              Metrics
            </Link>
            <ChevronRight className="h-4 w-4 text-gray-400" aria-hidden="true" />
            <span className="font-medium text-gray-900">{displayName}</span>
          </nav>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-[13px] text-gray-500">
              <Clock3 className="h-4 w-4" />
              Updated {formatRelativeTime(metric.updatedAt)}
            </span>
            {editable && isLlm ? (
              <Button type="button" size="sm" onClick={() => void saveMetric()} disabled={saving}>
                {saved ? <Check className="mr-2 h-4 w-4" /> : <Save className="mr-2 h-4 w-4" />}
                {saving ? "Saving..." : saved ? "Saved draft" : "Save metric"}
              </Button>
            ) : null}
          </div>
        </div>
        <div className="mt-6 max-w-4xl">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold text-gray-950">{displayName}</h1>
            <span className="inline-flex items-center rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
              {metric.type || "Code"}
            </span>
            <span className="inline-flex items-center rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
              {metric.level}
            </span>
            {!editable ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                <Lock className="h-3 w-3" />
                Read-only
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                <Check className="h-3 w-3" />
                Draft copy
              </span>
            )}
          </div>
          <p className="mt-2 text-[13px] leading-6 text-gray-600">
            {metric.description ||
              (isLlm
                ? "Measure this behavior with an LLM judge over runtime evidence."
                : "Computed directly by the evaluation engine from artifacts and evidence.")}
          </p>
        </div>
      </div>

      <Tabs key={isCopy ? "copy" : "locked"} defaultValue={defaultTab}>
        <div className="px-6">
          <TabsList className="w-full justify-start gap-7">
            {tabs.map(([value, label]) => (
              <TabsTrigger key={value} value={value}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value={isCopy && isLlm ? "editor" : "configure"} className="mt-0">
          {!isLlm ? (
            <div className="border-t border-gray-200">
              <CodeMetricOverview metric={metric} />
            </div>
          ) : (
          <div className="grid min-h-[680px] grid-cols-1 border-t border-gray-200 lg:grid-cols-[368px_1fr]">
            <SidebarConfig
              metric={metric}
              editable={editable}
              integrations={integrations}
              selectedModel={selectedModel}
              selectedIntegrationId={selectedIntegrationId}
              modelMenuOpen={modelMenuOpen}
              onModelMenuOpenChange={setModelMenuOpen}
              onSelectIntegration={handleModelSelect}
              judgeCount={judgeCount}
              onJudgeCountChange={handleJudgeCountChange}
              judges={judges}
              outputType={outputType}
              onOutputTypeChange={handleOutputTypeChange}
              thresholds={thresholds}
              onThresholdsChange={(nextThresholds) => {
                setThresholds(nextThresholds);
                setSaved(false);
              }}
              onJudgesChange={(nextJudges) => {
                setJudges(nextJudges);
                setSaved(false);
              }}
            />
            <main className="space-y-7 bg-gray-50 px-5 py-6">
              {!editable ? <LockedNotice onDuplicate={duplicateMetric} /> : null}
              {editable && (saveError || validationErrors.length > 0) ? (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
                  {saveError ?? validationErrors[0]}
                </div>
              ) : null}
              {editable && saved ? (
                <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] text-emerald-800">
                  Draft metric configuration saved with {judgeCount} judge
                  {judgeCount === 1 ? "" : "s"} and {thresholds.length} threshold
                  {thresholds.length === 1 ? "" : "s"}.
                </div>
              ) : null}
              <PromptAssembly
                metric={metric}
                criteria={criteria}
                editable={editable}
                onChange={(value) => {
                  setCriteria(value);
                  setSaved(false);
                }}
              />
              {!editable ? (
                <div className="grid gap-4 border-t border-gray-200 pt-5 md:grid-cols-3">
                  <div className="flex items-start gap-3">
                    <Gauge className="mt-0.5 h-4 w-4 text-gray-500" />
                    <div>
                      <p className="text-[13px] font-medium text-gray-950">Pass threshold</p>
                      <p className="mt-1 text-[13px] text-gray-600">{passThreshold.toFixed(2)}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <ListChecks className="mt-0.5 h-4 w-4 text-gray-500" />
                    <div>
                      <p className="text-[13px] font-medium text-gray-950">Evidence required</p>
                      <p className="mt-1 text-[13px] text-gray-600">
                        {(metric.runtimeInputs.length || metric.requiredInputs.length) || "Runtime"} fields
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <CopyButton value={criteria} label="Copy rubric" />
                    <div>
                      <p className="text-[13px] font-medium text-gray-950">Rubric copy</p>
                      <p className="mt-1 text-[13px] text-gray-600">Copy the metric criteria</p>
                    </div>
                  </div>
                </div>
              ) : null}
            </main>
          </div>
          )}
        </TabsContent>

        {isLlm ? (
          <>
            <TabsContent value="test" className="mt-0">
              <TestMetricTab
                metric={metric}
                projectId={configurationProjectId}
                integrationId={selectedIntegrationId}
                criteria={criteria}
              />
            </TabsContent>

            <TabsContent value="history" className="mt-0">
              <VersionHistoryTab metric={metric} projectId={configurationProjectId} />
            </TabsContent>

            <TabsContent value="autotune" className="mt-0">
              <AutotuneQueueTab metric={metric} projectId={configurationProjectId} />
            </TabsContent>

            {showCalibration ? (
              <TabsContent value="calibration" className="mt-0 px-6 py-6">
                <MetricCalibrationTab metricName={metric.name} projectId="demo" />
              </TabsContent>
            ) : null}
          </>
        ) : null}
      </Tabs>
    </div>
  );
}
