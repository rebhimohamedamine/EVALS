"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  CalendarDays,
  ChevronDown,
  CopyPlus,
  Download,
  Funnel,
  LayoutGrid,
  Plus,
  PanelsTopLeft,
  Search,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { EvalDataset } from "@/types/evaluation";
import type { LLMJudgeIntegration } from "@/lib/api/evaluation";

export type ExportFormat = "csv" | "jsonl";
export type ExportColumnOption = { key: string; label: string };
export type SpanMetricName =
  | "faithfulness" | "relevance" | "instruction_adherence"
  | "tool_selection_accuracy" | "argument_correctness" | "hallucination_rate"
  | "reasoning_quality" | "context_precision" | "context_recall"
  | "execution_success_rate" | "exception_rate" | "runtime_ms" | "latency_ms"
  | "retry_count";
export type TraceMetricName =
  | "exact_match" | "execution_accuracy" | "valid_sql_rate" | "soft_f1"
  | "recovery_success" | "cost_per_trace" | "time_to_final_answer_ms"
  | "failure_mode" | "failure_recovery" | "tool_efficiency"
  | "agentic_planning_quality";
export type SessionMetricName =
  | "task_completion_rate" | "session_satisfaction_proxy" | "cost_per_success"
  | "session_success" | "production_reliability" | "long_session_stability"
  | "consistency" | "context_retention" | "user_correction_recovery";
export type ObservabilityMetricName = SpanMetricName | TraceMetricName | SessionMetricName;

type LogsToolbarProps = {
  activeLogsView: "sessions" | "traces" | "spans";
  viewMode: "all" | "high-span" | "tool-errors";
  timeRange: "1h" | "24h" | "7d" | "30d" | "all";
  searchQuery: string;
  searchColumn: string;
  sessionCount: number;
  traceCount: number;
  spanCount: number;
  selectedCount: number;
  actionPending?: "dataset" | "export" | "evaluate" | null;
  datasets: EvalDataset[];
  datasetsLoading: boolean;
  exportColumns: ExportColumnOption[];
  metricsComputing: boolean;
  expandCells: boolean;
  projectId: string;
  llmIntegrations: LLMJudgeIntegration[];
  columnVisibilityOptions: Array<{ key: string; label: string; visible: boolean }>;
  onLogsViewChange: (value: "sessions" | "traces" | "spans") => void;
  onViewModeChange: (value: "all" | "high-span" | "tool-errors") => void;
  onTimeRangeChange: (value: "1h" | "24h" | "7d" | "30d" | "all") => void;
  onSearchQueryChange: (value: string) => void;
  onSearchColumnChange: (value: string) => void;
  onToggleColumnVisibility: (columnKey: string) => void;
  onClearSelection: () => void;
  onOpenDatasetPicker: () => void;
  onAddToDataset: (datasetId: string, configureColumns: boolean) => void;
  onCreateDataset: (name: string, configureColumns: boolean) => void;
  onExport: (options: { name: string; format: ExportFormat; columns: string[] }) => void;
  onComputeMetrics: (metrics: ObservabilityMetricName[], integrationId?: string) => void;
  onExpandCellsChange: (value: boolean) => void;
};

export function LogsToolbar({
  activeLogsView,
  viewMode,
  timeRange,
  searchQuery,
  searchColumn,
  sessionCount,
  traceCount,
  spanCount,
  selectedCount,
  actionPending = null,
  datasets,
  datasetsLoading,
  exportColumns,
  metricsComputing,
  expandCells,
  projectId,
  llmIntegrations,
  columnVisibilityOptions,
  onLogsViewChange,
  onViewModeChange,
  onTimeRangeChange,
  onSearchQueryChange,
  onSearchColumnChange,
  onToggleColumnVisibility,
  onClearSelection,
  onOpenDatasetPicker,
  onAddToDataset,
  onCreateDataset,
  onExport,
  onComputeMetrics,
  onExpandCellsChange,
}: LogsToolbarProps) {
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const [showDatasetPicker, setShowDatasetPicker] = useState(false);
  const [showExportPicker, setShowExportPicker] = useState(false);
  const [showMetricPicker, setShowMetricPicker] = useState(false);
  const [configureColumns, setConfigureColumns] = useState(false);
  const [showCreateDataset, setShowCreateDataset] = useState(false);
  const [datasetQuery, setDatasetQuery] = useState("");
  const [newDatasetName, setNewDatasetName] = useState("");
  const [exportName, setExportName] = useState(`qwery-${activeLogsView}`);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("csv");
  const [exportColumnQuery, setExportColumnQuery] = useState("");
  const [selectedExportColumns, setSelectedExportColumns] = useState<Set<string>>(
    () => new Set(exportColumns.map((column) => column.key)),
  );
  const [selectedMetrics, setSelectedMetrics] = useState<Set<ObservabilityMetricName>>(
    new Set(["session_success"]),
  );
  const [selectedIntegrationId, setSelectedIntegrationId] = useState(
    llmIntegrations.find((integration) => integration.isDefault)?.id ??
      llmIntegrations[0]?.id ??
      "",
  );
  const menuRef = useRef<HTMLDivElement | null>(null);
  const datasetPickerRef = useRef<HTMLDivElement | null>(null);
  const exportPickerRef = useRef<HTMLDivElement | null>(null);
  const sessionLabel = sessionCount >= 1000 ? `${(sessionCount / 1000).toFixed(1)}K` : sessionCount;
  const traceLabel = traceCount >= 1000 ? `${(traceCount / 1000).toFixed(1)}K` : traceCount;
  const spanLabel = spanCount >= 1000 ? `${(spanCount / 1000).toFixed(1)}K` : spanCount;

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (!menuRef.current) {
        setShowColumnMenu(false);
      } else {
        const target = event.target as Node;
        if (!menuRef.current.contains(target)) {
          setShowColumnMenu(false);
        }
      }

      const target = event.target as Node;
      if (datasetPickerRef.current && !datasetPickerRef.current.contains(target)) {
        setShowDatasetPicker(false);
      }
      if (exportPickerRef.current && !exportPickerRef.current.contains(target)) {
        setShowExportPicker(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  useEffect(() => {
    setExportName(`qwery-${activeLogsView}`);
    setSelectedExportColumns(new Set(exportColumns.map((column) => column.key)));
  }, [activeLogsView, exportColumns]);

  useEffect(() => {
    setSelectedMetrics(
      new Set([
        activeLogsView === "sessions"
          ? "session_success"
          : activeLogsView === "traces"
            ? "execution_accuracy"
            : "execution_success_rate",
      ]),
    );
  }, [activeLogsView]);

  useEffect(() => {
    if (llmIntegrations.some((integration) => integration.id === selectedIntegrationId)) return;
    setSelectedIntegrationId(
      llmIntegrations.find((integration) => integration.isDefault)?.id ??
        llmIntegrations[0]?.id ??
        "",
    );
  }, [llmIntegrations, selectedIntegrationId]);

  const filteredDatasets = datasets.filter((dataset) =>
    `${dataset.name} ${dataset.description}`.toLowerCase().includes(datasetQuery.trim().toLowerCase()),
  );
  const filteredExportColumns = exportColumns.filter((column) =>
    column.label.toLowerCase().includes(exportColumnQuery.trim().toLowerCase()),
  );
  const visibleExportColumnKeys = new Set(
    columnVisibilityOptions.filter((column) => column.visible).map((column) => column.key),
  );
  const totalRowCount =
    activeLogsView === "sessions"
      ? sessionCount
      : activeLogsView === "traces"
        ? traceCount
        : spanCount;
  const metricOptions: Array<{
    value: ObservabilityMetricName;
    label: string;
    description: string;
  }> =
    activeLogsView === "sessions"
      ? [
          { value: "session_success", label: "Session Success", description: "Whether the session completed without trace failures." },
          { value: "task_completion_rate", label: "Task Completion Rate", description: "Share of traces that produced a final answer." },
          { value: "production_reliability", label: "Production Reliability", description: "Share of traces without a failure mode." },
          { value: "long_session_stability", label: "Long Session Stability", description: "Stability across turns in a longer session." },
          { value: "cost_per_success", label: "Cost per Success", description: "Total session cost in USD." },
          { value: "user_correction_recovery", label: "User Correction Recovery", description: "Recovery after user corrections." },
          { value: "session_satisfaction_proxy", label: "Session Satisfaction Proxy", description: "LLM-judged session satisfaction." },
          { value: "consistency", label: "Consistency", description: "LLM-judged consistency across the session." },
          { value: "context_retention", label: "Context Retention", description: "LLM-judged retention of earlier context." },
        ]
      : activeLogsView === "traces"
        ? [
            { value: "execution_accuracy", label: "Execution Accuracy", description: "Exact match with token-F1 fallback." },
            { value: "exact_match", label: "Exact Match", description: "Exact normalized output match." },
            { value: "soft_f1", label: "Soft F1", description: "Token overlap between expected and final output." },
            { value: "valid_sql_rate", label: "Valid SQL Rate", description: "Share of SQL candidates that are syntactically valid." },
            { value: "time_to_final_answer_ms", label: "Time to Final Answer", description: "Total trace latency in milliseconds." },
            { value: "cost_per_trace", label: "Cost per Trace", description: "Trace cost in USD." },
            { value: "failure_mode", label: "Failure Mode", description: "Classified trace failure mode." },
            { value: "failure_recovery", label: "Failure Recovery", description: "Whether the trace recovered after a failure." },
            { value: "recovery_success", label: "Recovery Success", description: "Successful output after failure evidence." },
            { value: "tool_efficiency", label: "Tool Efficiency", description: "Tool failures and retries." },
            { value: "agentic_planning_quality", label: "Agentic Planning Quality", description: "LLM-judged planning quality." },
          ]
        : [
            { value: "execution_success_rate", label: "Execution Success Rate", description: "Share of spans without errors." },
            { value: "exception_rate", label: "Exception Rate", description: "Share of spans that raised errors." },
            { value: "latency_ms", label: "Latency", description: "Average span latency in milliseconds." },
            { value: "runtime_ms", label: "Runtime", description: "Average span runtime in milliseconds." },
            { value: "retry_count", label: "Retry Count", description: "Total retries for the span." },
            { value: "tool_selection_accuracy", label: "Tool Selection Accuracy", description: "Expected versus selected tool." },
            { value: "argument_correctness", label: "Argument Correctness", description: "Expected versus supplied tool arguments." },
            { value: "faithfulness", label: "Faithfulness", description: "LLM-judged span faithfulness." },
            { value: "relevance", label: "Relevance", description: "LLM-judged span relevance." },
            { value: "instruction_adherence", label: "Instruction Adherence", description: "LLM-judged instruction adherence." },
            { value: "hallucination_rate", label: "Hallucination Rate", description: "LLM-judged hallucination rate." },
            { value: "reasoning_quality", label: "Reasoning Quality", description: "LLM-judged reasoning quality." },
            { value: "context_precision", label: "Context Precision", description: "LLM-judged context precision." },
            { value: "context_recall", label: "Context Recall", description: "LLM-judged context recall." },
          ];
  const llmMetricNames = new Set<ObservabilityMetricName>([
    "faithfulness",
    "relevance",
    "instruction_adherence",
    "hallucination_rate",
    "reasoning_quality",
    "context_precision",
    "context_recall",
    "agentic_planning_quality",
    "session_satisfaction_proxy",
    "consistency",
    "context_retention",
  ]);
  const hasSelectedLlmMetric = Array.from(selectedMetrics).some((metric) =>
    llmMetricNames.has(metric),
  );

  const searchColumnOptions =
    activeLogsView === "sessions"
      ? [
          { value: "all", label: "All session columns" },
          { value: "sessionId", label: "Session" },
          { value: "traces", label: "Traces" },
          { value: "tokens", label: "Tokens" },
          { value: "duration", label: "Duration" },
          { value: "firstMessage", label: "First message" },
          { value: "lastActive", label: "Last active" },
        ]
      : activeLogsView === "traces"
        ? [
            { value: "all", label: "All trace columns" },
            { value: "time", label: "Time" },
            { value: "traceId", label: "Trace ID" },
            { value: "sessionId", label: "Session" },
            { value: "input", label: "Input" },
            { value: "model", label: "Model" },
            { value: "spans", label: "Spans" },
            { value: "duration", label: "Duration" },
            { value: "tokens", label: "Tokens" },
            { value: "tools", label: "Tools" },
            { value: "status", label: "Status" },
          ]
        : [
            { value: "all", label: "All span columns" },
            { value: "time", label: "Time" },
            { value: "traceId", label: "Trace ID" },
            { value: "spanId", label: "Span ID" },
            { value: "operation", label: "Operation" },
            { value: "toolCall", label: "Tool call" },
            { value: "duration", label: "Duration" },
            { value: "status", label: "Status" },
            { value: "details", label: "Details" },
          ];

  return (
    <section className="overflow-x-auto rounded-lg border border-gray-200/80 bg-white p-2">
      <div className="flex min-w-max items-center gap-2">
        <div className="relative" ref={menuRef}>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="h-8 w-8 rounded-md border-gray-200 text-gray-600"
            aria-label="Show or hide table columns"
            onClick={() => setShowColumnMenu((current) => !current)}
          >
            <PanelsTopLeft className="h-4 w-4" />
          </Button>

          {showColumnMenu ? (
            <div className="absolute left-0 top-12 z-20 w-56 rounded-lg border border-gray-200 bg-white p-3 shadow-lg">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Visible Columns</p>
              <div className="space-y-2">
                {columnVisibilityOptions.map((option) => (
                  <label key={option.key} className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
                    <input
                      type="checkbox"
                      checked={option.visible}
                      onChange={() => onToggleColumnVisibility(option.key)}
                      className="h-4 w-4 rounded border-gray-300"
                    />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <label className="relative w-[150px]">
          <span className="sr-only">Trace view mode</span>
          <LayoutGrid className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-gray-400" />
          <select
            value={viewMode}
            onChange={(event) =>
              onViewModeChange(event.target.value as "all" | "high-span" | "tool-errors")
            }
            className="h-8 w-full appearance-none rounded-md border border-gray-200 bg-gray-50 pl-8 pr-7 text-[13px] font-medium text-gray-800"
          >
            <option value="all">Default View</option>
            <option value="high-span">High Span Count</option>
            <option value="tool-errors">Tool Error Traces</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-2 h-4 w-4 text-gray-400" />
        </label>

        {selectedCount > 0 ? (
          <div className="flex h-10 items-center gap-1 rounded-xl border border-gray-200 bg-gray-50 px-1">
            <span className="px-2 text-sm font-semibold text-gray-700">{selectedCount} selected</span>
            <div className="relative" ref={datasetPickerRef}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 bg-white"
                disabled={actionPending !== null}
                onClick={() => {
                  const nextOpen = !showDatasetPicker;
                  setShowDatasetPicker(nextOpen);
                  if (nextOpen) onOpenDatasetPicker();
                }}
              >
                <CopyPlus className="mr-1.5 h-4 w-4" />
                {actionPending === "dataset" ? "Copying..." : "Copy to Dataset"}
              </Button>

              {showDatasetPicker ? (
                <div className="absolute left-0 top-10 z-30 w-[380px] rounded-xl border border-gray-200 bg-white p-3 shadow-xl">
                  <div className="mb-3">
                    <div>
                      <p className="text-sm font-semibold text-gray-900">Copy to dataset</p>
                      <p className="text-xs text-gray-500">{selectedCount} selected rows</p>
                    </div>
                    <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm font-medium text-gray-800">
                      <input
                        type="checkbox"
                        checked={configureColumns}
                        onChange={(event) => setConfigureColumns(event.target.checked)}
                        className="h-4 w-4 rounded border-gray-300 accent-gray-900"
                      />
                      Configure columns
                    </label>
                  </div>

                  <label className="relative mb-2 block">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
                    <Input
                      value={datasetQuery}
                      onChange={(event) => setDatasetQuery(event.target.value)}
                      placeholder="Search datasets"
                      className="h-9 pl-9"
                    />
                  </label>

                  <div className="max-h-52 overflow-y-auto rounded-lg border border-gray-200">
                    {datasetsLoading ? (
                      <div className="h-16" aria-busy="true" />
                    ) : filteredDatasets.length > 0 ? (
                      filteredDatasets.map((dataset) => (
                        <button
                          key={dataset.id}
                          type="button"
                          className="flex w-full items-center justify-between border-b border-gray-100 px-3 py-2.5 text-left last:border-b-0 hover:bg-gray-50"
                          onClick={() => onAddToDataset(dataset.id, configureColumns)}
                        >
                          <span>
                            <span className="block text-sm font-medium text-gray-900">{dataset.name}</span>
                            <span className="block max-w-[270px] truncate text-xs text-gray-500">
                              {dataset.description || "No description"}
                            </span>
                          </span>
                          <span className="text-xs text-gray-400">{dataset.exampleCount ?? 0}</span>
                        </button>
                      ))
                    ) : (
                      <p className="px-3 py-6 text-center text-sm text-gray-500">No datasets found.</p>
                    )}
                  </div>

                  <div className="mt-3 border-t border-gray-200 pt-3">
                    {showCreateDataset ? (
                      <div className="flex gap-2">
                        <Input
                          autoFocus
                          value={newDatasetName}
                          onChange={(event) => setNewDatasetName(event.target.value)}
                          placeholder="New dataset name"
                          className="h-9"
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && newDatasetName.trim()) {
                              onCreateDataset(newDatasetName.trim(), configureColumns);
                            }
                          }}
                        />
                        <Button
                          type="button"
                          size="sm"
                          className="h-9"
                          disabled={!newDatasetName.trim() || actionPending !== null}
                          onClick={() => onCreateDataset(newDatasetName.trim(), configureColumns)}
                        >
                          Create
                        </Button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="flex w-full items-center rounded-lg px-2 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50"
                        onClick={() => setShowCreateDataset(true)}
                      >
                        <Plus className="mr-2 h-4 w-4" />
                        Create dataset
                      </button>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
            <div ref={exportPickerRef}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 bg-white"
                disabled={actionPending !== null}
                onClick={() => setShowExportPicker((current) => !current)}
              >
                <Download className="mr-1.5 h-4 w-4" />
                Export
              </Button>

              {showExportPicker ? (
                <div
                  className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4"
                  onMouseDown={() => setShowExportPicker(false)}
                >
                  <div
                    className="flex max-h-[88vh] w-full max-w-[680px] flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl"
                    onMouseDown={(event) => event.stopPropagation()}
                  >
                    <div className="flex items-center justify-between border-b border-gray-200 px-6 py-5">
                      <h2 className="text-xl font-semibold text-gray-950">Export Data</h2>
                      <button
                        type="button"
                        className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                        aria-label="Close export dialog"
                        onClick={() => setShowExportPicker(false)}
                      >
                        <X className="h-5 w-5" />
                      </button>
                    </div>

                    <div className="min-h-0 flex-1 px-6 py-5">
                      <p className="text-base text-gray-500">
                        Exporting <span className="font-semibold text-gray-900">{selectedCount}</span>{" "}
                        row{selectedCount === 1 ? "" : "s"} of {totalRowCount}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-base text-gray-500">
                          Exporting{" "}
                          <span className="font-semibold text-gray-900">{selectedExportColumns.size}</span>{" "}
                          columns
                        </p>
                        <div className="flex items-center gap-1.5 text-sm">
                          <span className="mr-1 text-gray-500">Select:</span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 px-3"
                            onClick={() =>
                              setSelectedExportColumns(new Set(exportColumns.map((column) => column.key)))
                            }
                          >
                            All
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 px-3"
                            onClick={() => setSelectedExportColumns(new Set())}
                          >
                            None
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 px-3"
                            onClick={() =>
                              setSelectedExportColumns(
                                new Set(
                                  exportColumns
                                    .filter((column) => visibleExportColumnKeys.has(column.key))
                                    .map((column) => column.key),
                                ),
                              )
                            }
                          >
                            Visible columns
                          </Button>
                        </div>
                      </div>

                      <label className="relative mt-4 block">
                        <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-gray-400" />
                        <Input
                          value={exportColumnQuery}
                          onChange={(event) => setExportColumnQuery(event.target.value)}
                          placeholder="Search columns"
                          className="h-11 rounded-lg pl-10"
                        />
                      </label>

                      <div className="mt-2 max-h-[300px] space-y-1 overflow-y-auto pr-1">
                        {filteredExportColumns.map((column) => (
                          <label
                            key={column.key}
                            className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-base text-gray-800 hover:bg-gray-50"
                          >
                            <input
                              type="checkbox"
                              checked={selectedExportColumns.has(column.key)}
                              onChange={() =>
                                setSelectedExportColumns((current) => {
                                  const next = new Set(current);
                                  if (next.has(column.key)) next.delete(column.key);
                                  else next.add(column.key);
                                  return next;
                                })
                              }
                              className="h-5 w-5 rounded border-gray-300 accent-violet-600"
                            />
                            {column.label}
                          </label>
                        ))}
                        {filteredExportColumns.length === 0 ? (
                          <p className="py-8 text-center text-sm text-gray-500">No columns found.</p>
                        ) : null}
                      </div>
                    </div>

                    <div className="grid grid-cols-[1fr_150px] gap-5 border-t border-gray-200 px-6 py-5">
                      <label className="text-sm font-medium text-gray-600">
                        File Name
                        <Input
                          value={exportName}
                          onChange={(event) => setExportName(event.target.value)}
                          placeholder={`qwery-${activeLogsView}`}
                          className="mt-1 h-11"
                        />
                      </label>
                      <label className="text-sm font-medium text-gray-600">
                        File Type
                        <select
                          value={exportFormat}
                          onChange={(event) => setExportFormat(event.target.value as ExportFormat)}
                          className="mt-1 h-11 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium uppercase text-gray-800"
                        >
                          <option value="csv">CSV</option>
                          <option value="jsonl">JSONL</option>
                        </select>
                      </label>
                      <p className="col-span-2 text-xs text-gray-400">
                        Exporting as &quot;{exportName.trim() || `qwery-${activeLogsView}`}.{exportFormat}&quot;
                      </p>
                    </div>

                    <div className="flex justify-end gap-3 bg-gray-50 px-6 py-5">
                      <Button type="button" variant="outline" onClick={() => setShowExportPicker(false)}>
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        className="bg-violet-600 px-6 hover:bg-violet-700"
                        disabled={!exportName.trim() || selectedExportColumns.size === 0}
                        onClick={() => {
                          onExport({
                            name: exportName.trim(),
                            format: exportFormat,
                            columns: exportColumns
                              .filter((column) => selectedExportColumns.has(column.key))
                              .map((column) => column.key),
                          });
                          setShowExportPicker(false);
                        }}
                      >
                        Export
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
            <Button
              type="button"
              size="sm"
              className="h-8"
              disabled={metricsComputing}
              onClick={() => setShowMetricPicker(true)}
            >
              <BarChart3 className="mr-1.5 h-4 w-4" />
              {metricsComputing ? "Computing..." : "Evaluate Metrics"}
            </Button>
            <button
              type="button"
              className="ml-1 rounded-md p-1.5 text-gray-500 hover:bg-gray-200 hover:text-gray-900"
              aria-label="Clear selected rows"
              onClick={onClearSelection}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="flex h-8 items-center gap-1">
            <button
              type="button"
              onClick={() => onLogsViewChange("sessions")}
              className={`inline-flex items-center rounded-full border px-3 py-1 text-[13px] transition-colors ${
                activeLogsView === "sessions"
                  ? "border-[#534AB7] bg-gray-100 font-medium text-gray-900"
                  : "border-gray-200 bg-white font-medium text-gray-600 hover:bg-gray-50"
              }`}
            >
              Sessions
              <span className={`ml-2 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${activeLogsView === "sessions" ? "bg-[#534AB7] text-white" : "bg-gray-100 text-gray-500"}`}>
                {sessionLabel}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onLogsViewChange("traces")}
              className={`inline-flex items-center rounded-full border px-3 py-1 text-[13px] transition-colors ${
                activeLogsView === "traces"
                  ? "border-[#534AB7] bg-gray-100 font-medium text-gray-900"
                  : "border-gray-200 bg-white font-medium text-gray-600 hover:bg-gray-50"
              }`}
            >
              Traces
              <span className={`ml-2 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${activeLogsView === "traces" ? "bg-[#534AB7] text-white" : "bg-gray-100 text-gray-500"}`}>
                {traceLabel}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onLogsViewChange("spans")}
              className={`inline-flex items-center rounded-full border px-3 py-1 text-[13px] transition-colors ${
                activeLogsView === "spans"
                  ? "border-[#534AB7] bg-gray-100 font-medium text-gray-900"
                  : "border-gray-200 bg-white font-medium text-gray-600 hover:bg-gray-50"
              }`}
            >
              Spans
              <span className={`ml-2 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${activeLogsView === "spans" ? "bg-[#534AB7] text-white" : "bg-gray-100 text-gray-500"}`}>
                {spanLabel}
              </span>
            </button>
          </div>
        )}

        <label className="relative w-[140px]">
          <span className="sr-only">Time range</span>
          <CalendarDays className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-gray-500" />
          <select
            value={timeRange}
            onChange={(event) =>
              onTimeRangeChange(event.target.value as "1h" | "24h" | "7d" | "30d" | "all")
            }
            className="h-8 w-full appearance-none rounded-md border border-gray-200 bg-white pl-8 pr-7 text-[13px] font-medium text-gray-800"
          >
            <option value="all">All time</option>
            <option value="1h">Last hour</option>
            <option value="24h">Last 24 hours</option>
            <option value="7d">Last week</option>
            <option value="30d">Last month</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-2 h-4 w-4 text-gray-400" />
        </label>

        <label className="relative w-[150px]">
          <span className="sr-only">Filter by column</span>
          <Funnel className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-gray-400" />
          <select
            value={searchColumn}
            onChange={(event) => onSearchColumnChange(event.target.value)}
            className="h-8 w-full appearance-none rounded-md border border-gray-200 bg-white pl-8 pr-7 text-[13px] font-medium text-gray-800"
          >
            {searchColumnOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-2 h-4 w-4 text-gray-400" />
        </label>

        <label className="relative w-[190px]">
          <span className="sr-only">Search and filter</span>
          <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-gray-400" />
          <Input
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.target.value)}
            placeholder="Search and filter"
            className="h-8 rounded-md border-gray-200 bg-gray-50 pl-8 text-[13px]"
          />
        </label>

        <label className="flex cursor-pointer items-center gap-2 whitespace-nowrap text-[13px] text-gray-600">
          <button
            type="button"
            role="switch"
            aria-checked={expandCells}
            onClick={() => onExpandCellsChange(!expandCells)}
            className={`relative h-5 w-9 rounded-full transition-colors ${
              expandCells ? "bg-[#534AB7]" : "bg-gray-200"
            }`}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                expandCells ? "translate-x-[18px]" : "translate-x-0.5"
              }`}
            />
          </button>
          Expand cells
        </label>

        <div className="ml-auto">
          <Button
            type="button"
            variant="outline"
            disabled={metricsComputing}
            className="h-8 rounded-md border-[#534AB7] bg-[#534AB7] px-3 text-[13px] font-medium text-white hover:bg-[#463E9F]"
            onClick={() => setShowMetricPicker((current) => !current)}
          >
            {metricsComputing ? "Computing..." : "Compute Metrics"}
          </Button>

        </div>
      </div>

      {showMetricPicker ? (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4"
          onMouseDown={() => setShowMetricPicker(false)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-[520px] flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-gray-200 px-5 py-4">
              <div>
                <h2 className="text-lg font-semibold text-gray-950">
                  Evaluate {activeLogsView}
                </h2>
                <p className="mt-1 text-sm text-gray-500">
                  Select metrics to add as columns to the {activeLogsView} table.
                </p>
              </div>
              <button
                type="button"
                className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                aria-label="Close metric selector"
                onClick={() => setShowMetricPicker(false)}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-4">
              {metricOptions.map((metric) => (
                <label
                  key={metric.value}
                  className="flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-gray-50"
                >
                  <input
                    type="checkbox"
                    checked={selectedMetrics.has(metric.value)}
                    onChange={() =>
                      setSelectedMetrics((current) => {
                        const next = new Set(current);
                        if (next.has(metric.value)) next.delete(metric.value);
                        else next.add(metric.value);
                        return next;
                      })
                    }
                    className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-gray-900"
                  />
                  <span>
                    <span className="flex items-center gap-2 text-sm font-medium text-gray-900">
                      {metric.label}
                      {llmMetricNames.has(metric.value) ? (
                        <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-700">
                          LLM Judge
                        </span>
                      ) : null}
                    </span>
                    <span className="block text-xs text-gray-500">{metric.description}</span>
                  </span>
                </label>
              ))}
            </div>

            {hasSelectedLlmMetric ? (
              <div className="border-t border-gray-200 px-5 py-4">
                {llmIntegrations.length > 0 ? (
                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium text-gray-700">Judge integration</span>
                    <select
                      value={selectedIntegrationId}
                      onChange={(event) => setSelectedIntegrationId(event.target.value)}
                      className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm"
                    >
                      {llmIntegrations.filter((integration) => integration.enabled).map((integration) => (
                        <option key={integration.id} value={integration.id}>
                          {integration.name} · {integration.config.model}
                          {integration.isDefault ? " (default)" : ""}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-gray-500">
                      One judge call is made per selected {activeLogsView.slice(0, -1)} for all selected LLM metrics.
                    </p>
                  </label>
                ) : (
                  <div className="rounded-lg border border-violet-200 bg-violet-50 p-4">
                    <p className="text-sm font-medium text-violet-950">
                      Add your integration to enable LLM metrics
                    </p>
                    <p className="mt-1 text-xs text-violet-700">
                      API keys are stored encrypted and are never sent to the browser during evaluation.
                    </p>
                    <Link
                      href={`/dashboard/projects/${encodeURIComponent(projectId)}/integrations`}
                      className="mt-3 inline-flex text-sm font-semibold text-violet-700 hover:text-violet-900"
                    >
                      Configure LLM integration
                    </Link>
                  </div>
                )}
              </div>
            ) : null}

            <div className="flex justify-end gap-3 border-t border-gray-200 bg-gray-50 px-5 py-4">
              <Button type="button" variant="outline" onClick={() => setShowMetricPicker(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={
                  selectedMetrics.size === 0 ||
                  (hasSelectedLlmMetric && !selectedIntegrationId)
                }
                onClick={() => {
                  onComputeMetrics(
                    Array.from(selectedMetrics),
                    hasSelectedLlmMetric ? selectedIntegrationId : undefined,
                  );
                  setShowMetricPicker(false);
                }}
              >
                Run Evaluation
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
