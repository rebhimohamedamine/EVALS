"use client";

import { useState } from "react";
import { LoaderCircle, Play, Square, X } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PipelinePortField } from "./pipeline-node-ports";

export type ExecutionField = {
  id: string;
  label: string;
  type: PipelinePortField["type"];
  value: string;
};

export type LoopRunNodeResult = {
  nodeId: string;
  label: string;
  type?: string;
  status: "success" | "error" | "running";
  output?: unknown;
  error?: string;
};

export type LoopRunResult = {
  index: number;
  total: number;
  caseId?: string;
  item?: unknown;
  status?: "success" | "error" | "running";
  nodes: LoopRunNodeResult[];
  output?: unknown;
};

type ExecutionInputPanelProps = {
  fields: ExecutionField[];
  running: boolean;
  onChange: (fieldId: string, value: string) => void;
  onExecute: () => void;
  onAbort?: () => void;
  loopRuns?: LoopRunResult[];
  selectedRunIndex?: number | null;
  onSelectedRunIndexChange?: (index: number) => void;
  /** When set, render loop-body inputs like the loop item panel (run list + read-only values). */
  loopBodyMode?: boolean;
};

function LoopRunSelect({
  runs,
  selectedIndex,
  onSelectedIndexChange,
}: {
  runs: LoopRunResult[];
  selectedIndex: number;
  onSelectedIndexChange: (index: number) => void;
}) {
  const activeIndex = runs.some((run) => run.index === selectedIndex)
    ? selectedIndex
    : (runs[runs.length - 1]?.index ?? 0);
  const selectedRun =
    runs.find((run) => run.index === activeIndex) ?? runs[0] ?? null;
  if (!selectedRun) return null;

  return (
    <label className="block shrink-0 space-y-1.5">
      <span className="text-[11px] font-medium uppercase tracking-wide text-gray-500">
        Run
      </span>
      <select
        value={String(selectedRun.index)}
        onChange={(event) => onSelectedIndexChange(Number(event.target.value))}
        className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-[13px] text-gray-900 outline-none focus:border-gray-400 focus:ring-2 focus:ring-gray-200"
      >
        {runs.map((run) => (
          <option key={run.index} value={run.index}>
            {`Run ${run.index + 1}/${run.total}`}
            {run.caseId ? ` — ${run.caseId}` : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

export function PipelineExecutionInputPanel({
  fields,
  running,
  onChange,
  onExecute,
  onAbort,
  loopRuns,
  selectedRunIndex,
  onSelectedRunIndexChange,
  loopBodyMode = false,
}: ExecutionInputPanelProps) {
  const showRunSelect =
    Boolean(loopRuns && loopRuns.length > 0) &&
    typeof selectedRunIndex === "number" &&
    Boolean(onSelectedRunIndexChange);

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <div className="border-b border-gray-200 px-6 py-6">
        <p className="text-[16px] font-bold uppercase tracking-wide text-gray-500">
          Inputs
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4">
        {showRunSelect && loopRuns && onSelectedRunIndexChange ? (
          <div className="mb-4">
            <LoopRunSelect
              runs={loopRuns}
              selectedIndex={selectedRunIndex}
              onSelectedIndexChange={onSelectedRunIndexChange}
            />
          </div>
        ) : null}
        {fields.length === 0 ? (
          <p className="text-sm text-gray-500">
            This node has no input ports. Connect an upstream node or pick a
            different node to test.
          </p>
        ) : loopBodyMode && showRunSelect ? (
          <div className="flex min-h-0 flex-1 flex-col space-y-4">
            {fields.map((field) => {
              if (!field.value) {
                return (
                  <p key={field.id} className="text-sm text-gray-500">
                    No input for this run.
                  </p>
                );
              }
              let parsed: unknown = field.value;
              try {
                parsed = JSON.parse(field.value) as unknown;
              } catch {
                // keep raw string
              }
              return (
                <OutputBlock
                  key={field.id}
                  label={field.label}
                  value={parsed}
                />
              );
            })}
          </div>
        ) : (
          <div className="space-y-4">
            {fields.map((field) => (
              <label key={field.id} className="block space-y-1.5">
                <span className="font-mono text-[12px] text-gray-700">
                  {field.label}
                </span>
                <textarea
                  value={field.value}
                  onChange={(event) => onChange(field.id, event.target.value)}
                  placeholder={field.type === "list" ? "[]" : ""}
                  spellCheck={false}
                  className="min-h-[220px] w-full resize-y rounded-md border border-gray-200 bg-white px-3 py-2 font-mono text-[12px] leading-5 text-gray-900 outline-none focus:border-gray-400 focus:ring-2 focus:ring-gray-200"
                />
              </label>
            ))}
          </div>
        )}
      </div>
      <div className="border-t border-gray-200 px-6 py-4">
        {running && onAbort ? (
          <Button
            type="button"
            onClick={onAbort}
            className="ml-auto flex h-9 bg-red-600 px-4 text-[13px] text-white hover:bg-red-700"
          >
            Abort
          </Button>
        ) : (
          <Button
            type="button"
            onClick={onExecute}
            disabled={running}
            className="ml-auto flex h-9 bg-emerald-600 px-4 text-[13px] text-white hover:bg-emerald-700"
          >
            {running ? (
              <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Play className="mr-2 h-4 w-4" />
            )}
            {running ? "Running" : "Execute"}
          </Button>
        )}
      </div>
    </div>
  );
}

type PipelineNodeExecutionOverlayProps = {
  onClose: () => void;
  inputPanel: ReactNode;
  configHeader: ReactNode;
  configBody: ReactNode;
  outputPanel: ReactNode;
};

export function PipelineNodeExecutionOverlay({
  onClose,
  inputPanel,
  configHeader,
  configBody,
  outputPanel,
}: PipelineNodeExecutionOverlayProps) {
  return (
    <div className="absolute inset-0 z-50">
      <button
        type="button"
        aria-label="Back to pipeline"
        className="absolute inset-0 z-0 bg-black/10"
        onClick={onClose}
      />
      <div className="relative z-10 flex h-full min-h-0 w-full">
        <div className="flex min-h-0 flex-1 justify-end py-10 pl-10">
          <div className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-l-lg border border-r-0 border-gray-200 bg-white shadow-sm">
            {inputPanel}
          </div>
        </div>
        <div className="my-5 flex min-h-0 w-[min(550px,25vw)] min-w-[350px] max-w-[550px] shrink-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
          {configHeader}
          <div className="min-h-0 flex-1 overflow-y-auto">{configBody}</div>
        </div>
        <div className="flex min-h-0 flex-1 justify-start py-10 pr-10">
          <div className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-r-lg border border-l-0 border-gray-200 bg-white shadow-sm">
            {outputPanel}
          </div>
        </div>
      </div>
    </div>
  );
}

type ExecutionConfigHeaderProps = {
  label: string;
  subtitle: string;
  icon: ReactNode;
  running: boolean;
  onExecute: () => void;
  onAbort?: () => void;
  onClose: () => void;
};

export function PipelineExecutionConfigHeader({
  label,
  subtitle,
  icon,
  running,
  onExecute,
  onAbort,
  onClose,
}: ExecutionConfigHeaderProps) {
  return (
    <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
      <div className="flex min-w-0 items-center gap-2.5">
        {icon}
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold text-gray-900">
            {label}
          </p>
          <p className="truncate text-[11px] text-gray-500">{subtitle}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {running && onAbort ? (
          <button
            type="button"
            onClick={onAbort}
            className="rounded p-1 text-red-500 hover:bg-red-50 hover:text-red-700"
            aria-label="Abort execution"
            title="Abort"
          >
            <Square className="h-4 w-4 fill-current" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onExecute}
            disabled={running}
            className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-50"
            aria-label="Execute node"
            title="Execute"
          >
            {running ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-900"
          aria-label="Back to pipeline"
          title="Back to pipeline"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

type ExecutionOutputPanelProps = {
  running: boolean;
  status?: "success" | "error" | "skipped" | "running";
  latencyMs?: number;
  error?: string;
  output?: unknown;
  outputFields: PipelinePortField[];
  loopRuns?: LoopRunResult[];
  loopRunMode?: "loop-item" | "body-node";
  bodyNodeId?: string;
  selectedRunIndex?: number | null;
  onSelectedRunIndexChange?: (index: number) => void;
};

function formatOutputValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function resolvePortOutputs(
  output: unknown,
  outputFields: PipelinePortField[],
): Array<{ id: string; label: string; value: unknown }> {
  if (
    output &&
    typeof output === "object" &&
    !Array.isArray(output) &&
    outputFields.length > 0
  ) {
    const record = output as Record<string, unknown>;
    const resolved = outputFields
      .map((field) => ({
        id: field.id,
        label: field.label,
        value: record[field.id],
      }))
      .filter((item) => item.value !== undefined);
    if (resolved.length > 0) return resolved;
  }
  return [{ id: "output", label: "output", value: output }];
}

export function isTruncatedOutputPreview(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return record["truncated"] === true && typeof record["preview"] === "string";
}

export function isLoopDoneShape(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Array.isArray(record["runs"]);
}

export function sanitizeDisplayOutput(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = { ...(value as Record<string, unknown>) };
  delete record["previousResults"];
  if (
    "item" in record &&
    "index" in record &&
    "total" in record &&
    Object.keys(record).every((key) =>
      ["index", "total", "item", "previousResults", "caseId"].includes(key),
    )
  ) {
    return record["item"];
  }
  return record;
}

export function parseLoopRunsFromOutput(output: unknown): LoopRunResult[] {
  if (!output || typeof output !== "object" || Array.isArray(output)) return [];
  const record = output as Record<string, unknown>;
  const runs = Array.isArray(record["runs"]) ? record["runs"] : null;
  if (!runs) return [];
  return runs.flatMap((run, index) => {
    if (!run || typeof run !== "object" || Array.isArray(run)) return [];
    const row = run as Record<string, unknown>;
    const nodes = Array.isArray(row["nodes"])
      ? row["nodes"].flatMap((node) => {
          if (!node || typeof node !== "object" || Array.isArray(node)) {
            return [];
          }
          const body = node as Record<string, unknown>;
          const status =
            body["status"] === "error"
              ? "error"
              : body["status"] === "running"
                ? "running"
                : "success";
          return [
            {
              nodeId: String(body["nodeId"] ?? ""),
              label: String(body["label"] ?? body["nodeId"] ?? "node"),
              type:
                typeof body["type"] === "string" ? body["type"] : undefined,
              status,
              output: sanitizeDisplayOutput(body["output"]),
              error:
                typeof body["error"] === "string" ? body["error"] : undefined,
            } satisfies LoopRunNodeResult,
          ];
        })
      : [];
    return [
      {
        index: typeof row["index"] === "number" ? row["index"] : index,
        total:
          typeof row["total"] === "number"
            ? row["total"]
            : typeof record["total"] === "number"
              ? record["total"]
              : runs.length,
        caseId: typeof row["caseId"] === "string" ? row["caseId"] : undefined,
        item: sanitizeDisplayOutput(row["item"]),
        nodes,
        output: sanitizeDisplayOutput(row["output"]),
      } satisfies LoopRunResult,
    ];
  });
}

function OutputBlock({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: unknown;
  tone?: "default" | "error";
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-1.5">
      <p className="font-mono text-[12px] font-medium text-gray-700">{label}</p>
      <pre
        className={cn(
          "min-h-[320px] flex-1 overflow-auto whitespace-pre-wrap rounded-md border p-3 font-mono text-[12px] leading-5",
          tone === "error"
            ? "border-red-200 bg-red-50 text-red-800"
            : "border-gray-200 bg-gray-50 text-gray-800",
        )}
      >
        {formatOutputValue(sanitizeDisplayOutput(value))}
      </pre>
    </div>
  );
}

function LoopRunsOutput({
  runs,
  mode = "loop-item",
  bodyNodeId,
  selectedIndex,
  onSelectedIndexChange,
}: {
  runs: LoopRunResult[];
  mode?: "loop-item" | "body-node";
  bodyNodeId?: string;
  selectedIndex?: number | null;
  onSelectedIndexChange?: (index: number) => void;
}) {
  const lastIndex = runs[runs.length - 1]?.index ?? runs[0]?.index ?? 0;
  const [uncontrolledIndex, setUncontrolledIndex] = useState(lastIndex);
  const activeSelected =
    typeof selectedIndex === "number" ? selectedIndex : uncontrolledIndex;
  const setActiveSelected = onSelectedIndexChange ?? setUncontrolledIndex;
  const activeIndex = runs.some((run) => run.index === activeSelected)
    ? activeSelected
    : lastIndex;
  const selectedRun =
    runs.find((run) => run.index === activeIndex) ?? runs[0] ?? null;

  if (!selectedRun) return null;

  const bodyNode =
    mode === "body-node" && bodyNodeId
      ? selectedRun.nodes.find((node) => node.nodeId === bodyNodeId)
      : undefined;

  const itemValue =
    selectedRun.item !== undefined
      ? sanitizeDisplayOutput(selectedRun.item)
      : selectedRun.output !== undefined
        ? sanitizeDisplayOutput(selectedRun.output)
        : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col space-y-4">
      <LoopRunSelect
        runs={runs}
        selectedIndex={activeIndex}
        onSelectedIndexChange={setActiveSelected}
      />

      {mode === "body-node" ? (
        bodyNode?.error ? (
          <OutputBlock label="output" value={bodyNode.error} tone="error" />
        ) : bodyNode?.output !== undefined ? (
          <OutputBlock label="output" value={bodyNode.output} />
        ) : selectedRun.output !== undefined &&
          selectedRun.nodes.length === 0 ? (
          <OutputBlock
            label="output"
            value={sanitizeDisplayOutput(selectedRun.output)}
          />
        ) : (
          <p className="text-sm text-gray-500">No output for this run yet.</p>
        )
      ) : itemValue !== undefined ? (
        <OutputBlock label="item" value={itemValue} />
      ) : (
        <p className="text-sm text-gray-500">No item for this run.</p>
      )}
    </div>
  );
}

export function PipelineExecutionOutputPanel({
  running,
  status,
  latencyMs,
  error,
  output,
  outputFields,
  loopRuns,
  loopRunMode = "loop-item",
  bodyNodeId,
  selectedRunIndex,
  onSelectedRunIndexChange,
}: ExecutionOutputPanelProps) {
  const parsedLoopRuns =
    loopRuns && loopRuns.length > 0
      ? loopRuns
      : parseLoopRunsFromOutput(output);
  const portOutputs = resolvePortOutputs(output, outputFields);

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <div className="flex items-center justify-between border-b border-gray-200 px-6 py-6">
        <p className="text-[16px] font-bold uppercase tracking-wide text-gray-500">
          Outputs
        </p>
        {status ? (
          <span
            className={cn(
              "text-[11px] font-medium",
              status === "success" ? "text-emerald-700" : "text-red-700",
            )}
          >
            {status}
            {latencyMs ? ` · ${latencyMs}ms` : ""}
          </span>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-4">
        {running ? (
          <div className="flex items-center gap-2 text-sm text-gray-600">
            <LoaderCircle className="h-4 w-4 animate-spin" />
            Running...
          </div>
        ) : error ? (
          <div className="flex min-h-0 flex-1 flex-col space-y-2">
            <p className="text-[11px] font-semibold uppercase text-red-600">
              Error
            </p>
            <pre className="min-h-[320px] flex-1 overflow-auto whitespace-pre-wrap rounded-md border border-red-200 bg-red-50 p-3 font-mono text-[12px] leading-5 text-red-800">
              {error}
            </pre>
          </div>
        ) : parsedLoopRuns.length > 0 ? (
          <LoopRunsOutput
            runs={parsedLoopRuns}
            mode={loopRunMode}
            bodyNodeId={bodyNodeId}
            selectedIndex={selectedRunIndex}
            onSelectedIndexChange={onSelectedRunIndexChange}
          />
        ) : output === undefined && !error ? (
          <p className="text-sm text-gray-500">Waiting for execution</p>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col space-y-4">
            {portOutputs.map((field) => (
              <OutputBlock
                key={field.id}
                label={field.label}
                value={field.value}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
