"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentType, DragEvent, MouseEvent } from "react";
import {
  BarChart3,
  ArrowLeft,
  BrainCircuit,
  CheckCircle2,
  ChevronUp,
  ChevronDown,
  FileSpreadsheet,
  FlaskConical,
  GitBranch,
  IterationCw,
  LoaderCircle,
  LogIn,
  MoreHorizontal,
  Play,
  Plus,
  Save,
  Search,
  Square,
  Tags,
  Trash2,
  Bot,
  Code2,
  Grid2X2,
  List,
  PanelsLeftRight,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useProgressJobs } from "@/components/progress/ProgressJobsProvider";
import {
  createEvalPipeline,
  fetchEvalBenchmarks,
  fetchEvalConnectors,
  fetchEvalDatasets,
  fetchEvalPipelineRun,
  fetchEvalPipelineRuns,
  fetchEvalPipelines,
  importEvalBenchmark,
  isBenchmarkDataset,
  runEvalPipelineStream,
  testEvalPipeline,
  updateEvalPipeline,
} from "@/lib/api/evaluation";
import type { EvalBenchmarkDefinition } from "@/lib/api/evaluation";
import { cn } from "@/lib/utils";
import type { EvalDataset } from "@/types/evaluation";
import type {
  EvalConnector,
  EvalPipeline,
  EvalPipelineEdge,
  EvalPipelineNodeExecution,
  EvalPipelineRunRecord,
  EvalPipelineNodeType,
  RunEvalPipelineResult,
  TestEvalPipelineResult,
} from "@/types/nocode-pipeline";
import {
  PipelineComponentPaletteItem,
  PipelineWorkflowNode,
} from "./PipelineWorkflowNode";
import {
  connectionBezierPath,
  deriveDatasetOutputFields,
  getInputPortY,
  getNodePortFields,
  getOutputPortY,
  isLoopIterationPort,
  normalizeLoopEdges,
  WORKFLOW_NODE_WIDTH,
} from "./pipeline-node-ports";
import {
  draggableVariableProps,
  variableDropProps,
  buildInputVariableCatalog,
  buildUpstreamVariableCatalog,
  insertAtCaret,
} from "./pipeline-variables";
import { VariableField } from "./PipelineVariableInsert";
import {
  PipelineAgentConfig,
  defaultCodeAgentConfig,
  defaultHttpAgentConfig,
  isAwaitingAgentType,
  pendingAgentConfig,
  type AgentType,
} from "./PipelineAgentConfig";
import { AgentTypePickerPanel } from "./AgentTypePickerPanel";
import {
  PipelineCodeEditor,
  defaultCodeForLanguage,
  normalizeCodeLanguage,
} from "./PipelineCodeEditor";
import {
  PipelineExecutionConfigHeader,
  PipelineExecutionInputPanel,
  PipelineExecutionOutputPanel,
  PipelineNodeExecutionOverlay,
  isLoopDoneShape,
  isTruncatedOutputPreview,
  parseLoopRunsFromOutput,
  sanitizeDisplayOutput,
  type ExecutionField,
  type LoopRunResult,
} from "./PipelineNodeExecutionPanels";

type DatasetOption = {
  id: string;
  name: string;
  projectId: string;
  kind: "dataset" | "benchmark" | "backend-benchmark";
  label: string;
  rowCount?: number;
  datasourceRoot?: string;
  stalePath: boolean;
  benchmarkId?: string;
  task?: string;
  split?: string;
};

type BenchmarkImportFilters = {
  split: string;
  requestBody: Record<string, unknown>;
  labelParts: string[];
};

type CanvasNode = {
  id: string;
  type: EvalPipelineNodeType;
  label: string;
  x: number;
  y: number;
  config: Record<string, unknown>;
};

type NodeTestState = {
  status: "success" | "error" | "skipped";
  output?: unknown;
  error?: string;
  latencyMs: number;
};

type WorkflowNodeState = {
  status: "running" | "success" | "error";
  output?: unknown;
  outputs?: Partial<Record<string, unknown>>;
  error?: string;
  exampleId?: string;
  iteration?: {
    index: number;
    total: number;
    caseId?: string;
  };
};

type WorkflowIterationState = WorkflowNodeState & {
  iteration: NonNullable<WorkflowNodeState["iteration"]>;
};

type ExecutionLog = {
  id: string;
  at: string;
  level: "info" | "success" | "error";
  message: string;
};

type DataViewMode = "json" | "table" | "schema";
type PipelineWorkspaceView = "list" | "editor" | "executions";
type PipelineListView = "list" | "grid";

type PipelineBuilderProps = {
  connectors: EvalConnector[];
  datasets: EvalDataset[];
  benchmarkDatasets: EvalDataset[];
  benchmarks: EvalBenchmarkDefinition[];
  pipelines: EvalPipeline[];
  defaultProjectId?: string;
  metricsBasePath?: string;
};

type PaletteItem = {
  type: EvalPipelineNodeType;
  label: string;
  icon: ComponentType<{ className?: string }>;
};

const PALETTE: PaletteItem[] = [
  { type: "file_reader", label: "File reader", icon: FileSpreadsheet },
  { type: "loop", label: "Loop over items", icon: IterationCw },
  { type: "code", label: "Code", icon: Code2 },
  { type: "agent", label: "Agent", icon: Bot },
  { type: "evaluator", label: "Evaluator", icon: BrainCircuit },
  { type: "aggregator", label: "Aggregator", icon: BarChart3 },
];

const OVERALL_METRICS = [
  { id: "exact_match", label: "Exact match" },
  { id: "string_similarity", label: "String similarity" },
  { id: "contains_match", label: "Contains" },
];

const EVALUATOR_METRIC_GROUPS = [
  {
    id: "overall",
    label: "Overall",
    metrics: OVERALL_METRICS,
  },
  {
    id: "sql",
    label: "SQL",
    metrics: [
      { id: "sql_exact_match", label: "SQL exact match" },
      { id: "sql_normalized_match", label: "SQL normalized match" },
      { id: "sql_syntax_valid", label: "SQL syntax valid" },
      { id: "sql_execution_valid", label: "SQL execution valid" },
      { id: "execution_accuracy", label: "Execution accuracy" },
      { id: "table_retrieval_f1", label: "Table retrieval F1" },
      { id: "column_mapping_f1", label: "Column mapping F1" },
      { id: "join_key_f1", label: "Join key F1" },
      { id: "predicate_f1", label: "Predicate F1" },
      { id: "query_decomposition_score", label: "Query decomposition" },
    ],
  },
  {
    id: "trace",
    label: "BIRD / Trace",
    metrics: [
      { id: "bird_execution_accuracy", label: "Execution Accuracy (EX)" },
      { id: "bird_valid_efficiency_score", label: "Valid Efficiency Score (VES)" },
      { id: "bird_soft_f1", label: "Soft F1-score" },
      { id: "bird_success_rate", label: "Success Rate (SR)" },
      { id: "goal_completion", label: "Goal completion" },
      { id: "soft_f1", label: "Soft F1" },
      { id: "exact_match", label: "Trace exact match" },
    ],
  },
] as const;
const DEFAULT_PIPELINE_CONNECTOR_TIMEOUT_MS = 180000;

type EvaluatorMetricCategory = (typeof EVALUATOR_METRIC_GROUPS)[number]["id"];

function nodeIcon(type: EvalPipelineNodeType) {
  if (type === "entry") return LogIn;
  return PALETTE.find((item) => item.type === type)?.icon ?? GitBranch;
}

function nodeVisual(type: EvalPipelineNodeType) {
  if (type === "entry" || type === "trigger") {
    return { accent: "#F59E0B", iconBackground: "rgba(245,158,11,0.15)" };
  }
  if (type === "loop") {
    return { accent: "#EA580C", iconBackground: "rgba(234,88,12,0.15)" };
  }
  if (type === "code" || type === "aggregator") {
    return { accent: "#378ADD", iconBackground: "rgba(55,138,221,0.15)" };
  }
  if (type === "agent" || type === "connector") {
    return { accent: "#0F766E", iconBackground: "rgba(15,118,110,0.15)" };
  }
  if (
    type === "dataset" ||
    type === "benchmark" ||
    type === "file_reader"
  ) {
    return { accent: "#0D9488", iconBackground: "rgba(13,148,136,0.15)" };
  }
  return { accent: "#1F4B4A", iconBackground: "rgba(31,75,74,0.15)" };
}

function nextLabel(type: EvalPipelineNodeType) {
  if (type === "entry") return "Entry point";
  if (type === "trigger") return "Trigger workflow";
  if (type === "dataset") return "Dataset";
  if (type === "benchmark") return "BIRD benchmark";
  if (type === "file_reader") return "File reader";
  if (type === "loop") return "Loop over items";
  if (type === "code") return "Code transform";
  if (type === "agent") return "Agent";
  if (type === "connector") return "AI connector";
  if (type === "evaluator") return "Evaluator";
  return "Aggregator";
}

function defaultConfig(type: EvalPipelineNodeType): Record<string, unknown> {
  if (type === "entry") {
    return {
      workflowInputs: [{ name: "input", type: "str", default: "" }],
    };
  }
  if (type === "evaluator") {
    return {
      agentVersion: "visual-pipeline-v1",
      // No default metrics here: the backend picks a benchmark-appropriate
      // default (BIRD trace metrics for BIRD, generic SQL metrics for other
      // SQL benchmarks) from the pipeline's dataset when this is left unset.
      // Hardcoding BIRD's metrics here used to override that for every
      // benchmark, which broke predicted/golden SQL capture for anything
      // that wasn't BIRD.
      metrics: {},
      groundTruthPath: "case.groundTruth",
      outputPath: "",
    };
  }
  if (type === "aggregator") {
    return {
      metrics: ["average_score", "pass_rate", "error_rate"],
    };
  }
  if (type === "code") {
    return {
      language: "python",
      code: defaultCodeForLanguage("python"),
    };
  }
  if (type === "agent") {
    return pendingAgentConfig();
  }
  if (type === "connector") {
    return {
      connectorId: "",
    };
  }
  if (type === "loop") {
    return {
      itemsPath: "input.cases",
      maxItems: 0,
    };
  }
  if (type === "file_reader") {
    return {
      fileType: "csv",
      location: "",
      delimiter: ",",
      hasHeader: true,
      sheetName: "",
      maxRows: 10000,
    };
  }
  return {};
}

function connectorLabel(connector?: EvalConnector) {
  if (!connector) return "Select connector";
  return `${connector.config.method} ${connector.config.url}`;
}

function asMetricsByCategory(config: Record<string, unknown>) {
  const metrics = config["metrics"];
  const empty = Object.fromEntries(
    EVALUATOR_METRIC_GROUPS.map((group) => [group.id, [] as string[]]),
  ) as Record<EvaluatorMetricCategory, string[]>;
  if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) {
    return empty;
  }
  const record = metrics as Record<string, unknown>;
  return Object.fromEntries(
    EVALUATOR_METRIC_GROUPS.map((group) => {
      const values = record[group.id];
      return [
        group.id,
        Array.isArray(values)
          ? values.filter((metric): metric is string => typeof metric === "string")
          : [],
      ];
    }),
  ) as Record<EvaluatorMetricCategory, string[]>;
}

function asMetrics(config: Record<string, unknown>) {
  return asMetricsByCategory(config).overall;
}

function evaluatorMetricCount(config: Record<string, unknown>) {
  return Object.values(asMetricsByCategory(config)).reduce(
    (sum, values) => sum + values.length,
    0,
  );
}

function resolveDatasetNode(nodeList: CanvasNode[]) {
  return (
    nodeList.find((node) => node.type === "entry") ??
    nodeList.find((node) => node.type === "dataset") ??
    nodeList.find((node) => node.type === "benchmark")
  );
}

function triggerReachableNodes(
  nodeList: CanvasNode[],
  edgeList: EvalPipelineEdge[],
) {
  const outgoing = new Map<string, string[]>();
  for (const edge of edgeList) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
  }

  const reachable = new Set<string>();
  const walk = (nodeId: string) => {
    if (reachable.has(nodeId)) return;
    reachable.add(nodeId);
    for (const next of outgoing.get(nodeId) ?? []) {
      walk(next);
    }
  };

  for (const node of nodeList) {
    if (node.type === "entry" || node.type === "trigger") walk(node.id);
  }

  return nodeList.filter((node) => reachable.has(node.id));
}

function triggerRunnableNodes(
  nodeList: CanvasNode[],
  edgeList: EvalPipelineEdge[],
) {
  const reachableNodes = triggerReachableNodes(nodeList, edgeList);
  if (reachableNodes.length === 0) return [];

  const reachableIds = new Set(reachableNodes.map((node) => node.id));
  const incoming = new Map<string, string[]>();
  for (const edge of edgeList) {
    if (!reachableIds.has(edge.from) || !reachableIds.has(edge.to)) continue;
    incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), edge.from]);
  }

  const nodeById = new Map(reachableNodes.map((node) => [node.id, node]));
  const visited = new Set<string>();
  const order: CanvasNode[] = [];
  const visit = (nodeId: string) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    for (const previous of incoming.get(nodeId) ?? []) {
      visit(previous);
    }
    const node = nodeById.get(nodeId);
    if (node) order.push(node);
  };

  for (const node of reachableNodes) {
    visit(node.id);
  }
  return order;
}

function formatExecutionFieldValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(sanitizeDisplayOutput(value), null, 2);
  } catch {
    return String(value);
  }
}

function loopRunItem(run: LoopRunResult | null | undefined): unknown {
  if (!run) return undefined;
  if (run.item !== undefined) return sanitizeDisplayOutput(run.item);
  if (run.output !== undefined) return sanitizeDisplayOutput(run.output);
  return undefined;
}

function resolvePortValueFromNodeOutput(
  output: unknown,
  fromPort: string,
): unknown {
  if (output === undefined) return undefined;
  if (fromPort === "default") return output;
  if (!output || typeof output !== "object" || Array.isArray(output)) {
    return undefined;
  }
  const record = output as Record<string, unknown>;
  return fromPort in record ? record[fromPort] : undefined;
}

function resolveConnectedInputValues(input: {
  nodeId: string;
  edges: EvalPipelineEdge[];
  nodes: CanvasNode[];
  workflowNodeStates: Partial<Record<string, WorkflowNodeState>>;
  nodeTestStates: Partial<Record<string, NodeTestState>>;
}): Record<string, unknown> {
  const values: Record<string, unknown> = {};

  for (const edge of input.edges) {
    if (edge.to !== input.nodeId) continue;
    const toPort = edge.toPort ?? "default";
    const fromPort = edge.fromPort ?? "default";
    const source = input.nodes.find((node) => node.id === edge.from);
    const workflowState = input.workflowNodeStates[edge.from];
    const testState = input.nodeTestStates[edge.from];
    if (source?.type === "loop" && isLoopIterationPort(fromPort)) {
      const loopPortOutput = workflowState?.outputs?.loop;
      if (
        loopPortOutput !== undefined &&
        !isTruncatedOutputPreview(loopPortOutput) &&
        !isLoopDoneShape(loopPortOutput)
      ) {
        values[toPort] = sanitizeDisplayOutput(loopPortOutput);
        continue;
      }
      // Never bind the finished `done` aggregate / truncated preview as a loop item.
      continue;
    }
    const portOutput =
      workflowState?.outputs?.[fromPort] ??
      (fromPort === "default" ? workflowState?.output : undefined) ??
      resolvePortValueFromNodeOutput(workflowState?.output, fromPort) ??
      (fromPort === "default" ? testState?.output : undefined) ??
      resolvePortValueFromNodeOutput(testState?.output, fromPort);

    if (
      portOutput === undefined ||
      isTruncatedOutputPreview(portOutput) ||
      isLoopDoneShape(portOutput)
    ) {
      continue;
    }
    values[toPort] = portOutput;
  }

  return values;
}

function loopBodyNodeIds(
  nodeList: CanvasNode[],
  edgeList: EvalPipelineEdge[],
  loopNodeId?: string,
) {
  const outgoing = new Map<string, EvalPipelineEdge[]>();
  for (const edge of edgeList) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge]);
  }

  const ids = new Set<string>();
  const visit = (nodeId: string) => {
    for (const edge of outgoing.get(nodeId) ?? []) {
      if (ids.has(edge.to)) continue;
      ids.add(edge.to);
      visit(edge.to);
    }
  };

  for (const node of nodeList) {
    if (node.type !== "loop") continue;
    if (loopNodeId && node.id !== loopNodeId) continue;
    for (const edge of outgoing.get(node.id) ?? []) {
      if (!isLoopIterationPort(edge.fromPort)) continue;
      if (ids.has(edge.to)) continue;
      ids.add(edge.to);
      visit(edge.to);
    }
  }

  for (const node of nodeList) {
    if (node.type === "loop") ids.delete(node.id);
  }

  return ids;
}

function enclosingLoopId(
  nodeId: string,
  nodeList: CanvasNode[],
  edgeList: EvalPipelineEdge[],
) {
  const node = nodeList.find((item) => item.id === nodeId);
  if (node?.type === "loop") return nodeId;
  for (const loop of nodeList) {
    if (loop.type !== "loop") continue;
    if (loopBodyNodeIds(nodeList, edgeList, loop.id).has(nodeId)) {
      return loop.id;
    }
  }
  for (const edge of edgeList) {
    if (edge.to !== nodeId) continue;
    const source = nodeList.find((item) => item.id === edge.from);
    if (source?.type === "loop" && isLoopIterationPort(edge.fromPort)) {
      return source.id;
    }
  }
  return null;
}

function resolveConnectedInputValuesForIteration(input: {
  nodeId: string;
  edges: EvalPipelineEdge[];
  nodes: CanvasNode[];
  iterationIndex: number;
  loopRuns: LoopRunResult[];
  iterationStates: Partial<Record<string, WorkflowIterationState[]>>;
  workflowNodeStates: Partial<Record<string, WorkflowNodeState>>;
  nodeTestStates: Partial<Record<string, NodeTestState>>;
}): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  const run =
    input.loopRuns.find((item) => item.index === input.iterationIndex) ?? null;

  for (const edge of input.edges) {
    if (edge.to !== input.nodeId) continue;
    const toPort = edge.toPort ?? "default";
    const fromPort = edge.fromPort ?? "default";
    const source = input.nodes.find((node) => node.id === edge.from);

    if (source?.type === "loop" && isLoopIterationPort(fromPort)) {
      const loopItem =
        loopRunItem(run) ??
        sanitizeDisplayOutput(
          input.iterationStates[edge.from]?.find(
            (row) => row.iteration.index === input.iterationIndex,
          )?.output,
        );
      if (loopItem !== undefined) values[toPort] = loopItem;
      continue;
    }

    const iterationOutput = input.iterationStates[edge.from]?.find(
      (row) => row.iteration.index === input.iterationIndex,
    )?.output;
    if (iterationOutput !== undefined) {
      values[toPort] =
        fromPort === "default"
          ? iterationOutput
          : resolvePortValueFromNodeOutput(iterationOutput, fromPort) ??
            iterationOutput;
      continue;
    }

    const workflowState = input.workflowNodeStates[edge.from];
    const testState = input.nodeTestStates[edge.from];
    const portOutput =
      workflowState?.outputs?.[fromPort] ??
      (fromPort === "default" ? workflowState?.output : undefined) ??
      resolvePortValueFromNodeOutput(workflowState?.output, fromPort) ??
      (fromPort === "default" ? testState?.output : undefined) ??
      resolvePortValueFromNodeOutput(testState?.output, fromPort);
    if (portOutput !== undefined) values[toPort] = portOutput;
  }

  return values;
}

function loopRunsFromIterationStates(input: {
  loopNodeId: string;
  bodyNodeIds: Set<string>;
  nodes: CanvasNode[];
  iterationStates: Partial<Record<string, WorkflowIterationState[]>>;
}): LoopRunResult[] {
  const byIndex = new Map<number, LoopRunResult>();

  for (const row of input.iterationStates[input.loopNodeId] ?? []) {
    const itemRecord =
      row.output && typeof row.output === "object" && !Array.isArray(row.output)
        ? (row.output as Record<string, unknown>)
        : null;
    byIndex.set(row.iteration.index, {
      index: row.iteration.index,
      total: row.iteration.total,
      caseId: row.iteration.caseId,
      item: itemRecord?.["item"] ?? row.output,
      status: row.status,
      nodes: [],
      output: row.output,
    });
  }

  for (const bodyId of input.bodyNodeIds) {
    const bodyNode = input.nodes.find((node) => node.id === bodyId);
    for (const row of input.iterationStates[bodyId] ?? []) {
      const existing = byIndex.get(row.iteration.index);
      const run: LoopRunResult = existing ?? {
        index: row.iteration.index,
        total: row.iteration.total,
        caseId: row.iteration.caseId,
        status: "success",
        nodes: [],
      };
      run.nodes = [
        ...run.nodes.filter((node) => node.nodeId !== bodyId),
        {
          nodeId: bodyId,
          label: bodyNode?.label ?? bodyId,
          type: bodyNode?.type,
          status: row.status,
          output: row.output,
          error: row.error,
        },
      ];
      if (row.status === "error") run.status = "error";
      else if (row.status === "running" && run.status !== "error") {
        run.status = "running";
      }
      byIndex.set(row.iteration.index, run);
    }
  }

  return Array.from(byIndex.values()).sort((a, b) => a.index - b.index);
}

function updateMetrics(
  config: Record<string, unknown>,
  category: EvaluatorMetricCategory,
  metrics: string[],
) {
  return {
    ...config,
    metrics: {
      ...(typeof config["metrics"] === "object" &&
      config["metrics"] !== null &&
      !Array.isArray(config["metrics"])
        ? (config["metrics"] as Record<string, unknown>)
        : {}),
      [category]: metrics,
    },
  };
}

function resultHref(runId: string, metricsBasePath: string) {
  return `${metricsBasePath}/${encodeURIComponent(runId)}`;
}

function parseJson(value: string, label: string): unknown {
  try {
    return value.trim().length > 0 ? JSON.parse(value) : {};
  } catch {
    throw new Error(`${label} contains invalid JSON.`);
  }
}

function payloadTextFromConnector(connector?: EvalConnector) {
  return JSON.stringify(connector?.config.payloadTemplate ?? {}, null, 2);
}

function payloadTextFromNode(node: CanvasNode, connector?: EvalConnector) {
  const text = node.config["payloadTemplateText"];
  if (typeof text === "string") return text;
  return payloadTextFromConnector(connector);
}

function pipelineToCanvasNodes(pipeline: EvalPipeline): CanvasNode[] {
  return pipeline.nodes.map((node, index) => {
    const config = { ...node.config };
    if (
      (node.type === "connector" || node.type === "agent") &&
      config["payloadTemplateText"] === undefined &&
      config["payloadTemplate"] !== undefined
    ) {
      config["payloadTemplateText"] = JSON.stringify(
        config["payloadTemplate"],
        null,
        2,
      );
    }
    if (
      (node.type === "connector" || node.type === "agent") &&
      config["headersText"] === undefined &&
      config["headers"] !== undefined
    ) {
      config["headersText"] = JSON.stringify(config["headers"], null, 2);
    }
    return {
      id: node.id,
      type: node.type,
      label: node.label ?? nextLabel(node.type),
      x: typeof node.x === "number" ? node.x : 96 + index * 240,
      y: typeof node.y === "number" ? node.y : 180 + (index % 3) * 110,
      config,
    };
  });
}

function latestExecution(
  executions: EvalPipelineNodeExecution[],
): EvalPipelineNodeExecution | undefined {
  return executions.at(-1);
}

function nodeExecutionStatus(
  executions: EvalPipelineNodeExecution[],
): EvalPipelineNodeExecution["status"] | undefined {
  if (executions.some((execution) => execution.status === "error")) {
    return "error";
  }
  return latestExecution(executions)?.status;
}

function ReadOnlyPipelineCanvas({
  pipeline,
  nodeExecutions = [],
}: {
  pipeline: EvalPipeline;
  nodeExecutions?: EvalPipelineNodeExecution[];
}) {
  const nodes = pipelineToCanvasNodes(pipeline);
  const [selectedNodeId, setSelectedNodeId] = useState(nodes[0]?.id ?? null);
  const [selectedIterationIndex, setSelectedIterationIndex] = useState<
    number | null
  >(null);
  const [openReplaySections, setOpenReplaySections] = useState({
    input: true,
    parameters: true,
    output: true,
  });
  const minX = Math.min(...nodes.map((node) => node.x), 0);
  const minY = Math.min(...nodes.map((node) => node.y), 0);
  const normalizedNodes = nodes.map((node) => ({
    ...node,
    x: node.x - minX + 28,
    y: node.y - minY + 28,
  }));
  const width =
    Math.max(...normalizedNodes.map((node) => node.x + 190), 420);
  const height =
    Math.max(...normalizedNodes.map((node) => node.y + 92), 220);
  const executionsByNode = new Map<string, EvalPipelineNodeExecution[]>();
  for (const execution of nodeExecutions) {
    executionsByNode.set(execution.nodeId, [
      ...(executionsByNode.get(execution.nodeId) ?? []),
      execution,
    ]);
  }
  const selectedNode =
    nodes.find((node) => node.id === selectedNodeId) ?? nodes[0] ?? null;
  const selectedExecutions = selectedNode
    ? executionsByNode.get(selectedNode.id) ?? []
    : [];
  const selectedIterations = Array.from(
    new Map(
      selectedExecutions
        .filter((execution) => execution.iteration)
        .map((execution) => [execution.iteration?.index, execution]),
    ).values(),
  );
  const selectedExecution =
    selectedIterationIndex !== null
      ? selectedIterations.find(
          (execution) => execution.iteration?.index === selectedIterationIndex,
        ) ?? latestExecution(selectedExecutions)
      : latestExecution(selectedExecutions);
  const selectedStatus = nodeExecutionStatus(selectedExecutions);
  const selectedInputs = selectedNode
    ? pipeline.edges
        .filter((edge) => edge.to === selectedNode.id)
        .map((edge) => {
          const sourceNode = nodes.find((node) => node.id === edge.from);
          const sourceExecutions = executionsByNode.get(edge.from) ?? [];
          const sourceExecution =
            edge.fromPort && edge.fromPort !== "default"
              ? [...sourceExecutions]
                  .reverse()
                  .find((execution) => execution.port === edge.fromPort)
              : latestExecution(sourceExecutions);
          return {
            edgeId: edge.id ?? `${edge.from}-${edge.to}`,
            node: sourceNode,
            execution: sourceExecution,
          };
        })
    : [];

  const toggleReplaySection = (
    section: keyof typeof openReplaySections,
  ) => {
    setOpenReplaySections((current) => ({
      ...current,
      [section]: !current[section],
    }));
  };

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_340px] overflow-hidden bg-white">
      <div className="overflow-auto bg-[#F7F7F8] bg-[radial-gradient(circle_at_1px_1px,#D1D5DB_1.5px,transparent_0)] bg-[size:20px_20px]">
        <div className="relative" style={{ width, height }}>
          <svg className="absolute inset-0 h-full w-full">
            {pipeline.edges.map((edge) => {
              const from = normalizedNodes.find((node) => node.id === edge.from);
              const to = normalizedNodes.find((node) => node.id === edge.to);
              if (!from || !to) return null;
              const sourceStatus = nodeExecutionStatus(
                executionsByNode.get(edge.from) ?? [],
              );
              const x1 = from.x + 170;
              const y1 = from.y + 32;
              const x2 = to.x;
              const y2 = to.y + 32;
              const mid = Math.max(36, Math.abs(x2 - x1) / 2);
              const reached =
                sourceStatus === "success" || sourceStatus === "error";
              const path = `M ${x1} ${y1} C ${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2} ${y2}`;
              const edgeKey = edge.id ?? `${edge.from}-${edge.to}`;
              return (
                <g key={edgeKey}>
                  <path
                    id={`replay-edge-${edgeKey.replace(/[^a-zA-Z0-9_-]/g, "-")}`}
                    d={path}
                    fill="none"
                    stroke={reached ? "#1F4B4A" : "#9CA3AF"}
                    strokeLinecap="round"
                    strokeWidth="1.5"
                  />
                  {reached ? (
                    <circle r="3" fill="#1F4B4A">
                      <animateMotion
                        dur="600ms"
                        repeatCount="indefinite"
                        path={path}
                      />
                    </circle>
                  ) : null}
                </g>
              );
            })}
          </svg>
          {normalizedNodes.map((node) => {
            const Icon = nodeIcon(node.type);
            const executions = executionsByNode.get(node.id) ?? [];
            const status = nodeExecutionStatus(executions);
            const latest = latestExecution(executions);
            const selected = selectedNode?.id === node.id;
            return (
              <button
                key={node.id}
                type="button"
                onClick={() => {
                  setSelectedNodeId(node.id);
                  setSelectedIterationIndex(null);
                }}
                className={cn(
                  "absolute h-[72px] w-[170px] rounded-[10px] border bg-white p-3 text-left transition",
                  selected && "ring-2 ring-[#1F4B4A]/25",
                  status === "success" && "border-2 border-[#1D9E75]",
                  status === "error" && "border-2 border-[#E24B4A]",
                  status === "running" && "border-2 border-[#1F4B4A]",
                  !status && "border-gray-300",
                )}
                style={{ left: node.x, top: node.y }}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-accent-soft text-[#1F4B4A]"
                  >
                    {status === "running" ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <Icon className="h-4 w-4" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-gray-950">
                      {node.label}
                    </p>
                    <p className="text-xs text-gray-500">{node.type}</p>
                  </div>
                </div>
                {latest?.iteration ? (
                  <span className="absolute bottom-2 right-2 text-[11px] text-gray-500">
                    {latest.iteration.index + 1}/{latest.iteration.total}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <aside className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] border-l border-gray-200 bg-white">
        <div className="border-b border-gray-200 p-4">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-medium text-gray-950">
              {selectedNode?.label ?? "No node selected"}
            </p>
            <Badge
                className={
                  selectedStatus === "success"
                    ? "bg-emerald-100 text-emerald-700"
                    : selectedStatus === "error"
                      ? "bg-red-100 text-red-700"
                      : selectedStatus === "running"
                        ? "bg-accent-soft text-[#1F4B4A]"
                        : "bg-gray-100 text-gray-600"
                }
              >
                {selectedStatus ?? "not run"}
              </Badge>
          </div>
        </div>
        <div className="min-h-0 overflow-auto">
          <section className="border-b border-gray-200">
            <button type="button" onClick={() => toggleReplaySection("input")} className="flex h-10 w-full items-center justify-between px-4 text-[13px] font-medium text-gray-700 hover:bg-gray-50">
              Input
              <ChevronDown className={cn("h-4 w-4 transition", openReplaySections.input && "rotate-180")} />
            </button>
            {openReplaySections.input && selectedInputs.length > 0 ? (
              <div className="space-y-3">
                {selectedInputs.map((input) => (
                  <div
                    key={input.edgeId}
                    className="grid h-52 grid-rows-[36px_minmax(0,1fr)] overflow-hidden border-t border-gray-200 bg-gray-50"
                  >
                    <div className="flex items-center justify-between border-b border-gray-200 px-3 py-2">
                      <p className="truncate text-xs font-semibold text-gray-700">
                        {input.node?.label ?? input.edgeId}
                      </p>
                      <Badge className="bg-gray-100 text-gray-700">
                        {input.execution?.status ?? "input"}
                      </Badge>
                    </div>
                    <DataViewer
                      value={input.execution?.output}
                      error={input.execution?.error}
                    />
                  </div>
                ))}
              </div>
            ) : openReplaySections.input ? (
              <div className="py-8 text-center text-xs text-gray-500">
                No recorded input
              </div>
            ) : null}
          </section>

          <section className="border-b border-gray-200">
            <button type="button" onClick={() => toggleReplaySection("parameters")} className="flex h-10 w-full items-center justify-between px-4 text-[13px] font-medium text-gray-700 hover:bg-gray-50">
              Parameters
              <ChevronDown className={cn("h-4 w-4 transition", openReplaySections.parameters && "rotate-180")} />
            </button>
            {openReplaySections.parameters ? (
              <div className="px-4 pb-3">
                {Object.entries(selectedNode?.config ?? {}).map(([key, value]) => (
                  <div key={key} className="grid min-h-9 grid-cols-[110px_minmax(0,1fr)] items-center border-b border-gray-100 py-2 last:border-0">
                    <span className="truncate text-xs text-gray-500">{key}</span>
                    <span className="truncate font-mono text-xs text-gray-800" title={previewJson(value)}>{previewJson(value)}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {selectedIterations.length > 0 ? (
              <select
                value={String(
                  selectedIterationIndex ??
                    selectedIterations.at(-1)?.iteration?.index ??
                    0,
                )}
                onChange={(event) =>
                  setSelectedIterationIndex(Number(event.target.value))
                }
                className="mx-4 mb-3 h-9 w-[calc(100%-2rem)] rounded-md border border-gray-200 bg-white px-2 text-xs text-gray-700"
              >
                {selectedIterations.map((execution) => (
                  <option
                    key={`${execution.nodeId}-${execution.iteration?.index}-${execution.status}`}
                    value={execution.iteration?.index ?? 0}
                  >
                    {`Iteration ${(execution.iteration?.index ?? 0) + 1}/${execution.iteration?.total ?? 1}`}
                    {execution.iteration?.caseId
                      ? ` - ${execution.iteration.caseId}`
                      : ""}
                  </option>
                ))}
              </select>
            ) : null}
          </section>

          <section>
            <button type="button" onClick={() => toggleReplaySection("output")} className="flex h-10 w-full items-center justify-between px-4 text-[13px] font-medium text-gray-700 hover:bg-gray-50">
              Output
              <ChevronDown className={cn("h-4 w-4 transition", openReplaySections.output && "rotate-180")} />
            </button>
            {openReplaySections.output ? <div className="h-80 overflow-hidden border-t border-gray-200 bg-gray-50">
              {selectedExecution?.output !== undefined || selectedExecution?.error ? (
                <DataViewer
                  value={selectedExecution.output}
                  error={selectedExecution.error}
                />
              ) : (
                <div className="flex h-full items-center justify-center text-center text-sm text-gray-500">
                  No recorded output for this node.
                </div>
              )}
            </div> : null}
          </section>
        </div>
      </aside>
    </div>
  );
}

function previewJson(value: unknown) {
  if (value === undefined) return "";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    ) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        return value;
      }
    }
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function normalizeJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return value;
    }
  }
  return value;
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function firstDefined(...values: unknown[]): unknown {
  return values.find((value) => value !== undefined && value !== null);
}

function normalizeNodeInputPreview(value: unknown): unknown {
  const record = objectRecord(normalizeJsonValue(value));
  if (!record) return value;

  const item = objectRecord(record["item"]);
  const example = objectRecord(record["example"]);
  const source = item ?? example ?? record;
  const metadata = objectRecord(source["metadata"]) ?? objectRecord(record["metadata"]);
  const benchmark =
    objectRecord(source["benchmark"]) ?? objectRecord(record["benchmark"]);

  const databaseId = firstDefined(
    benchmark?.["databaseId"],
    benchmark?.["id"],
    metadata?.["birdDbId"],
    metadata?.["spiderDbId"],
    metadata?.["databaseId"],
    record["databaseId"],
    source["databaseId"],
  );
  const question = firstDefined(
    benchmark?.["question"],
    metadata?.["birdQuestion"],
    metadata?.["spiderQuestion"],
    source["question"],
    source["input"],
    record["question"],
  );
  const groundTruth = firstDefined(
    source["groundTruth"],
    source["goldenOutput"],
    benchmark?.["goldenSql"],
    benchmark?.["groundTruth"],
    metadata?.["birdGroundTruthSql"],
    metadata?.["birdGoldenSql"],
    metadata?.["spiderGroundTruthSql"],
    record["groundTruth"],
  );
  const sqlitePath = firstDefined(
    benchmark?.["sqlitePath"],
    benchmark?.["datasourcePath"],
    metadata?.["sqlitePath"],
    metadata?.["datasourcePath"],
    source["sqlitePath"],
    source["datasourcePath"],
    record["sqlitePath"],
    record["datasourcePath"],
  );
  const duckdbPath = firstDefined(
    benchmark?.["duckdbPath"],
    metadata?.["duckdbPath"],
    source["duckdbPath"],
    record["duckdbPath"],
  );
  const datasourcePath = firstDefined(
    benchmark?.["datasourcePath"],
    metadata?.["datasourcePath"],
    source["datasourcePath"],
    record["datasourcePath"],
    duckdbPath,
    sqlitePath,
  );
  const evidence = firstDefined(
    benchmark?.["evidence"],
    metadata?.["birdEvidence"],
    metadata?.["evidence"],
    source["evidence"],
    record["evidence"],
  );
  const difficulty = firstDefined(
    benchmark?.["difficulty"],
    metadata?.["birdDifficulty"],
    metadata?.["difficulty"],
    source["difficulty"],
    record["difficulty"],
  );

  return {
    ...record,
    ...(metadata ? { metadata } : {}),
    ...(benchmark ? { benchmark } : {}),
    ...(source["id"] !== undefined ? { id: source["id"] } : {}),
    ...(question !== undefined ? { question } : {}),
    ...(groundTruth !== undefined ? { groundTruth } : {}),
    ...(databaseId !== undefined ? { databaseId } : {}),
    ...(sqlitePath !== undefined ? { sqlitePath } : {}),
    ...(duckdbPath !== undefined ? { duckdbPath } : {}),
    ...(datasourcePath !== undefined ? { datasourcePath } : {}),
    ...(evidence !== undefined ? { evidence } : {}),
    ...(difficulty !== undefined ? { difficulty } : {}),
  };
}

function templateVariables(value: string) {
  return Array.from(value.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g))
    .map((match) => match[1]?.trim())
    .filter((item): item is string => Boolean(item));
}

function jsonType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `array[${value.length}]`;
  return typeof value;
}

function schemaRows(value: unknown, prefix = "", limit = 80) {
  const rows: Array<{ field: string; type: string }> = [];
  const visit = (current: unknown, path: string, depth: number) => {
    if (rows.length >= limit || depth > 5) return;
    if (path) rows.push({ field: path, type: jsonType(current) });
    if (current === null || typeof current !== "object") return;
    if (Array.isArray(current)) {
      if (current.length > 0) visit(current[0], path ? `${path}.0` : "0", depth + 1);
      return;
    }
    for (const [key, next] of Object.entries(current as Record<string, unknown>)) {
      visit(next, path ? `${path}.${key}` : key, depth + 1);
    }
  };
  visit(normalizeJsonValue(value), prefix, 0);
  if (rows.length === 0) {
    rows.push({ field: "value", type: jsonType(normalizeJsonValue(value)) });
  }
  return rows;
}

function tableRows(value: unknown) {
  const normalized = normalizeJsonValue(value);
  if (Array.isArray(normalized)) {
    const objectRows = normalized.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item),
    );
    if (objectRows.length > 0) {
      const columns = Array.from(
        new Set(objectRows.flatMap((row) => Object.keys(row))),
      ).slice(0, 8);
      return {
        columns,
        rows: objectRows.slice(0, 50).map((row) =>
          Object.fromEntries(columns.map((column) => [column, row[column]])),
        ),
      };
    }
  }
  if (normalized && typeof normalized === "object") {
    return {
      columns: ["field", "value"],
      rows: Object.entries(normalized as Record<string, unknown>)
        .slice(0, 80)
        .map(([field, rowValue]) => ({ field, value: rowValue })),
    };
  }
  return {
    columns: ["value"],
    rows: [{ value: normalized }],
  };
}

function compactCell(value: unknown) {
  const normalized = normalizeJsonValue(value);
  if (normalized === null) return "null";
  if (normalized === undefined) return "";
  if (typeof normalized === "object") return previewJson(normalized);
  return String(normalized);
}

function itemCountLabel(value: unknown): string | null {
  const normalized = normalizeJsonValue(value);
  if (Array.isArray(normalized)) return `${normalized.length} items total`;
  if (!normalized || typeof normalized !== "object") return null;
  const record = normalized as Record<string, unknown>;
  if (
    record["item"] &&
    typeof record["index"] === "number" &&
    typeof record["total"] === "number"
  ) {
    return `${record["index"] + 1}/${record["total"]} item`;
  }
  if (record["item"] && typeof record["index"] === "number") return "1 item";
  if (Array.isArray(record["cases"])) return `${record["cases"].length} items total`;
  if (Array.isArray(record["results"])) return `${record["results"].length} items total`;
  if (typeof record["total"] === "number") {
    return record["total"] === 1 ? "1 item total" : `${record["total"]} items total`;
  }
  return null;
}

function isEvaluationOutput(value: unknown): value is {
  score: number;
  passed: boolean;
  metrics?: unknown[];
  caseId?: string;
} {
  const record = objectRecord(normalizeJsonValue(value));
  return (
    Boolean(record) &&
    typeof record?.["score"] === "number" &&
    typeof record?.["passed"] === "boolean"
  );
}

function localDraggableVariableProps(path?: string) {
  if (!path) return {};
  return draggableVariableProps(path);
}

function JsonTree({
  value,
  depth = 0,
  path,
}: {
  value: unknown;
  depth?: number;
  path?: string;
}) {
  const normalized = normalizeJsonValue(value);
  if (normalized === null) {
    return <span className="text-gray-500">null</span>;
  }
  if (typeof normalized === "string") {
    return <span className="text-blue-600">{JSON.stringify(normalized)}</span>;
  }
  if (typeof normalized === "number") {
    return <span className="text-amber-600">{String(normalized)}</span>;
  }
  if (typeof normalized === "boolean") {
    return <span className="text-[#1F4B4A]">{String(normalized)}</span>;
  }
  if (Array.isArray(normalized)) {
    if (normalized.length === 0) return <span className="text-gray-500">[]</span>;
    return (
      <div className="space-y-1">
        <span className="text-gray-500">array[{normalized.length}]</span>
        <div className="space-y-1 border-l border-gray-200 pl-3">
          {normalized.slice(0, 30).map((item, index) => (
            <div key={index} className="grid grid-cols-[34px_minmax(0,1fr)] gap-2">
              <span
                className={cn(
                  "text-right text-gray-400",
                  path && "cursor-grab hover:text-gray-950",
                )}
                {...localDraggableVariableProps(path ? `${path}.${index}` : undefined)}
              >
                {index}
              </span>
              <JsonTree
                value={item}
                depth={depth + 1}
                path={path ? `${path}.${index}` : undefined}
              />
            </div>
          ))}
          {normalized.length > 30 ? (
            <span className="text-gray-400">+ {normalized.length - 30} more</span>
          ) : null}
        </div>
      </div>
    );
  }
  if (normalized && typeof normalized === "object") {
    const entries = Object.entries(normalized as Record<string, unknown>);
    if (entries.length === 0) return <span className="text-gray-500">{"{}"}</span>;
    return (
      <div className="space-y-1">
        {entries.slice(0, 60).map(([key, item]) => (
          <div
            key={`${depth}-${key}`}
            className="grid grid-cols-[minmax(92px,34%)_minmax(0,1fr)] gap-3 rounded border border-transparent px-2 py-1 hover:border-gray-200 hover:bg-white"
          >
            <span
              className={cn(
                "truncate font-medium text-gray-900",
                path && "cursor-grab hover:text-gray-950",
              )}
              {...localDraggableVariableProps(path ? `${path}.${key}` : undefined)}
            >
              {key}
            </span>
            <JsonTree
              value={item}
              depth={depth + 1}
              path={path ? `${path}.${key}` : undefined}
            />
          </div>
        ))}
        {entries.length > 60 ? (
          <span className="text-gray-400">+ {entries.length - 60} more fields</span>
        ) : null}
      </div>
    );
  }
  return <span>{String(normalized)}</span>;
}

function DataViewer({
  value,
  variablePrefix,
  error,
}: {
  value: unknown;
  variablePrefix?: string;
  error?: string;
}) {
  const [mode, setMode] = useState<DataViewMode>("json");
  const normalized = normalizeJsonValue(value);
  const table = tableRows(normalized);
  const schema = schemaRows(normalized);

  if (error) {
    return (
      <pre className="h-full overflow-auto whitespace-pre-wrap break-words p-4 text-xs leading-5 text-red-700">
        {error}
      </pre>
    );
  }

  return (
    <div className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <div className="border-b border-gray-200 bg-white px-3 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex">
            {(["json", "table", "schema"] as DataViewMode[]).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setMode(item)}
                className={cn(
                  "border-b-2 px-2.5 py-2 text-xs font-medium capitalize",
                  mode === item
                    ? "border-[#1F4B4A] text-gray-950"
                    : "border-transparent text-gray-500 hover:text-gray-950",
                )}
              >
                {item}
              </button>
            ))}
          </div>
          <span className="rounded bg-gray-100 px-2 py-1 font-mono text-[11px] text-gray-600">
            {jsonType(normalized)}
          </span>
        </div>
      </div>
      <div className="min-h-0 overflow-auto bg-gray-50 p-3 text-left font-mono text-xs leading-[1.6] text-gray-800">
        {mode === "json" ? (
          <JsonTree value={normalized} path={variablePrefix} />
        ) : null}
        {mode === "table" ? (
          <table className="w-full table-fixed border-separate border-spacing-0 overflow-hidden rounded-md border border-gray-200 bg-white">
            <thead>
              <tr>
                {table.columns.map((column) => (
                  <th
                    key={column}
                    className={cn(
                      "border-b border-gray-200 bg-gray-100 px-3 py-2 text-left text-[11px] font-medium text-gray-500",
                      variablePrefix && "cursor-grab hover:text-gray-950",
                    )}
                    {...localDraggableVariableProps(
                      variablePrefix ? `${variablePrefix}.${column}` : undefined,
                    )}
                  >
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, index) => (
                <tr key={index} className="align-top">
                  {table.columns.map((column) => (
                    <td
                      key={column}
                      className="border-b border-gray-100 px-3 py-2 font-mono text-[11px] text-gray-700"
                    >
                      <div className="max-h-28 overflow-auto whitespace-pre-wrap break-words">
                        {compactCell((row as Record<string, unknown>)[column])}
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {mode === "schema" ? (
          <table className="w-full table-fixed border-separate border-spacing-0 overflow-hidden rounded-md border border-gray-200 bg-white">
            <thead>
              <tr>
                <th className="w-[68%] border-b border-gray-200 bg-gray-100 px-3 py-2 text-left text-[11px] font-medium text-gray-500">
                  Field
                </th>
                <th className="border-b border-gray-200 bg-gray-100 px-3 py-2 text-left text-[11px] font-medium text-gray-500">
                  Type
                </th>
              </tr>
            </thead>
            <tbody>
              {schema.map((row) => (
                <tr key={row.field}>
                  <td
                    className={cn(
                      "border-b border-gray-100 px-3 py-2 font-mono text-[11px] text-gray-800",
                      variablePrefix && "cursor-grab hover:text-gray-950",
                    )}
                    {...localDraggableVariableProps(
                      variablePrefix ? `${variablePrefix}.${row.field}` : undefined,
                    )}
                  >
                    {row.field}
                  </td>
                  <td className="border-b border-gray-100 px-3 py-2 font-mono text-[11px] text-gray-500">
                    {row.type}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </div>
  );
}

function templateRoot(variable: string) {
  return variable.split(/[.[\s]/)[0] ?? variable;
}

function flattenJsonPaths(
  value: unknown,
  prefix: string,
  limit = 28,
): string[] {
  const paths: string[] = [];
  const visit = (current: unknown, path: string, depth: number) => {
    if (paths.length >= limit || depth > 4) return;
    if (current === null || current === undefined) return;
    if (typeof current !== "object") {
      paths.push(path);
      return;
    }
    if (Array.isArray(current)) {
      if (current.length === 0) {
        paths.push(path);
        return;
      }
      visit(current[0], `${path}.0`, depth + 1);
      return;
    }
    const entries = Object.entries(current as Record<string, unknown>);
    if (entries.length === 0) {
      paths.push(path);
      return;
    }
    for (const [key, next] of entries) {
      if (!/^[A-Za-z_$][\w$]*$/.test(key)) continue;
      visit(next, `${path}.${key}`, depth + 1);
    }
  };
  visit(value, prefix, 0);
  return paths;
}

function numberMetadata(
  metadata: Record<string, unknown> | undefined,
  key: string,
) {
  const value = metadata?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stringMetadata(
  metadata: Record<string, unknown> | undefined,
  key: string,
) {
  const value = metadata?.[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function datasetOption(dataset: EvalDataset, kind: DatasetOption["kind"]) {
  const rowCount = numberMetadata(dataset.sourceMetadata, "rowCount");
  const datasourceRoot = stringMetadata(dataset.sourceMetadata, "datasourceRoot");
  const stalePath =
    kind === "benchmark" && datasourceRoot
      ? !datasourceRoot.includes("\\evals\\") &&
        !datasourceRoot.includes("/evals/") &&
        !datasourceRoot.includes("\\qwery-eval\\") &&
        !datasourceRoot.includes("/qwery-eval/")
      : false;
  const status = kind === "benchmark" && datasourceRoot
    ? stalePath
      ? "old path"
      : "ready"
    : undefined;
  const detail = [
    dataset.projectId,
    rowCount !== undefined ? `${rowCount} rows` : undefined,
    status,
  ]
    .filter(Boolean)
    .join(" - ");

  return {
    id: dataset.id,
    name: dataset.name,
    projectId: dataset.projectId,
    kind,
    label: detail ? `${dataset.name} (${detail})` : dataset.name,
    rowCount,
    datasourceRoot,
    stalePath,
  };
}

function backendBenchmarkOptions(
  benchmarks: EvalBenchmarkDefinition[],
): DatasetOption[] {
  return benchmarks.map((benchmark) => ({
    id: `backend:${benchmark.id}`,
    name: benchmark.name,
    projectId: "qwery-core",
    kind: "backend-benchmark" as const,
    label: `${benchmark.name} (${benchmark.dataset})`,
    stalePath: false,
    benchmarkId: benchmark.id,
    split: benchmark.defaultSplit,
  }));
}

type ConnectionDraft = {
  fromNodeId: string;
  fromPort: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

type HoveredInputPort = {
  nodeId: string;
  portId: string;
} | null;

const PIPELINE_META_STORAGE_KEY = "evals-pipeline-list-meta";

type PipelineListMeta = Record<
  string,
  { active?: boolean; tags?: string[]; hidden?: boolean }
>;

function relativeTime(value: string) {
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return "Unknown";
  const elapsed = Date.now() - timestamp;
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return new Date(timestamp).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

export function PipelineBuilder({
  connectors,
  datasets,
  benchmarkDatasets,
  benchmarks,
  pipelines,
  defaultProjectId = "qwery-core",
  metricsBasePath = "/dashboard/metrics",
}: PipelineBuilderProps) {
  const { failOperation, finishOperation, startOperation } =
    useProgressJobs();
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const testAbortControllerRef = useRef<AbortController | null>(null);
  const panRef = useRef<{
    active: boolean;
    x: number;
    y: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const [pipelineName, setPipelineName] = useState("Untitled pipeline");
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [canvasZoom, setCanvasZoom] = useState(1);
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [edges, setEdges] = useState<EvalPipelineEdge[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectionDraft, setConnectionDraft] = useState<ConnectionDraft | null>(
    null,
  );
  const [hoveredInputPort, setHoveredInputPort] =
    useState<HoveredInputPort>(null);
  const [selectedOutputPorts, setSelectedOutputPorts] = useState<
    Partial<Record<string, "default" | "loop" | "done">>
  >({});
  const [createdPipeline, setCreatedPipeline] = useState<EvalPipeline | null>(
    null,
  );
  const [runResult, setRunResult] = useState<RunEvalPipelineResult | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [testingNodeId, setTestingNodeId] = useState<string | null>(null);
  const [nodeTestStates, setNodeTestStates] = useState<
    Partial<Record<string, NodeTestState>>
  >({});
  const [workflowNodeStates, setWorkflowNodeStates] = useState<
    Partial<Record<string, WorkflowNodeState>>
  >({});
  const [workflowIterationStates, setWorkflowIterationStates] = useState<
    Partial<Record<string, WorkflowIterationState[]>>
  >({});
  const [selectedIterationIndexes, setSelectedIterationIndexes] = useState<
    Partial<Record<string, number>>
  >({});
  const [logsOpen, setLogsOpen] = useState(false);
  const [editorMenuOpen, setEditorMenuOpen] = useState(false);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [executionLogs, setExecutionLogs] = useState<ExecutionLog[]>([]);
  const [workspaceView, setWorkspaceView] =
    useState<PipelineWorkspaceView>("list");
  const [executionRows, setExecutionRows] = useState<EvalPipelineRunRecord[]>(
    [],
  );
  const [selectedExecutionRunId, setSelectedExecutionRunId] = useState<
    string | null
  >(null);
  const [loadingExecutions, setLoadingExecutions] = useState(false);
  const [loadingExecutionDetail, setLoadingExecutionDetail] = useState(false);
  const [pipelineRows, setPipelineRows] = useState(pipelines);
  const [connectorRows, setConnectorRows] = useState(connectors);
  const [datasetRows, setDatasetRows] = useState(datasets);
  const [benchmarkDatasetRows, setBenchmarkDatasetRows] =
    useState(benchmarkDatasets);
  const [benchmarkRows, setBenchmarkRows] = useState(benchmarks);
  const [workspaceBootstrapLoading, setWorkspaceBootstrapLoading] = useState(false);
  const [showHiddenPipelines, setShowHiddenPipelines] = useState(false);
  const [pipelineRuns, setPipelineRuns] = useState<EvalPipelineRunRecord[]>([]);
  const [pipelineMeta, setPipelineMeta] = useState<PipelineListMeta>({});
  const [pipelineSearch, setPipelineSearch] = useState("");
  const [pipelineTagFilter, setPipelineTagFilter] = useState("all");
  const [pipelineStatusFilter, setPipelineStatusFilter] = useState<
    "all" | "active" | "inactive"
  >("all");
  const [pipelineListView, setPipelineListView] =
    useState<PipelineListView>("list");
  const [pipelineMenuId, setPipelineMenuId] = useState<string | null>(null);
  const [executionPanelOpen, setExecutionPanelOpen] = useState(false);
  const [executionInputDrafts, setExecutionInputDrafts] = useState<
    Record<string, Record<string, string>>
  >({});

  const datasetOptions = useMemo<DatasetOption[]>(
    () => [
      ...datasetRows.map((dataset) => datasetOption(dataset, "dataset")),
      ...benchmarkDatasetRows.map((dataset) =>
        datasetOption(dataset, "benchmark"),
      ),
      ...backendBenchmarkOptions(benchmarkRows),
    ],
    [benchmarkDatasetRows, benchmarkRows, datasetRows],
  );

  useEffect(() => {
    let cancelled = false;

    async function loadWorkspaceData() {
      setWorkspaceBootstrapLoading(true);
      try {
        const [connectorList, datasetList, pipelineList, benchmarkList] =
          await Promise.all([
            fetchEvalConnectors(defaultProjectId),
            fetchEvalDatasets(defaultProjectId),
            fetchEvalPipelines(defaultProjectId),
            fetchEvalBenchmarks(),
          ]);
        if (cancelled) return;
        setConnectorRows(connectorList);
        setDatasetRows(
          datasetList.filter((dataset) => !isBenchmarkDataset(dataset)),
        );
        setBenchmarkDatasetRows(datasetList.filter(isBenchmarkDataset));
        setBenchmarkRows(benchmarkList);
        setPipelineRows(pipelineList);
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? err.message
            : "Failed to load pipelines workspace data.",
        );
      } finally {
        if (!cancelled) setWorkspaceBootstrapLoading(false);
      }
    }

    void loadWorkspaceData();
    return () => {
      cancelled = true;
    };
  }, [defaultProjectId]);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(PIPELINE_META_STORAGE_KEY);
      if (stored) setPipelineMeta(JSON.parse(stored) as PipelineListMeta);
    } catch {
      window.localStorage.removeItem(PIPELINE_META_STORAGE_KEY);
    }
    void fetchEvalPipelineRuns()
      .then(setPipelineRuns)
      .catch(() => setPipelineRuns([]));
  }, []);

  useEffect(() => {
    window.localStorage.setItem(
      PIPELINE_META_STORAGE_KEY,
      JSON.stringify(pipelineMeta),
    );
  }, [pipelineMeta]);

  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? null;
  const loopEdges = useMemo(
    () => normalizeLoopEdges(nodes, edges),
    [edges, nodes],
  );

  useEffect(() => {
    if (!selectedNode || selectedNode.type === "entry") {
      setExecutionPanelOpen(false);
    }
  }, [selectedNode?.id, selectedNode?.type]);
  const selectedNodeOutputFields = useMemo(() => {
    if (!selectedNode) return [];
    return getNodePortFields(selectedNode.type, selectedNode.config).outputs;
  }, [selectedNode]);
  const selectedEnclosingLoopId = useMemo(() => {
    if (!selectedNode) return null;
    return enclosingLoopId(selectedNode.id, nodes, loopEdges);
  }, [loopEdges, nodes, selectedNode]);
  const isLoopBodyNode = Boolean(
    selectedNode &&
      selectedNode.type !== "loop" &&
      selectedEnclosingLoopId,
  );
  const selectedLoopRuns = useMemo((): LoopRunResult[] => {
    if (!selectedEnclosingLoopId) return [];
    const fromIterations = loopRunsFromIterationStates({
      loopNodeId: selectedEnclosingLoopId,
      bodyNodeIds: loopBodyNodeIds(nodes, loopEdges, selectedEnclosingLoopId),
      nodes,
      iterationStates: workflowIterationStates,
    });
    const doneOutput =
      workflowNodeStates[selectedEnclosingLoopId]?.outputs?.done ??
      (isLoopDoneShape(workflowNodeStates[selectedEnclosingLoopId]?.output)
        ? workflowNodeStates[selectedEnclosingLoopId]?.output
        : undefined) ??
      (isLoopDoneShape(nodeTestStates[selectedEnclosingLoopId]?.output)
        ? nodeTestStates[selectedEnclosingLoopId]?.output
        : undefined);
    const fromDone = isTruncatedOutputPreview(doneOutput)
      ? []
      : parseLoopRunsFromOutput(doneOutput);
    // Prefer the finished `done.runs` list (full item dropdown) once available.
    if (fromDone.length > 0) return fromDone;
    return fromIterations;
  }, [
    loopEdges,
    nodeTestStates,
    nodes,
    selectedEnclosingLoopId,
    workflowIterationStates,
    workflowNodeStates,
  ]);
  const selectedLoopRunsForNode = useMemo((): LoopRunResult[] => {
    if (!selectedNode || !isLoopBodyNode) return selectedLoopRuns;
    const iterations = workflowIterationStates[selectedNode.id] ?? [];
    if (iterations.length === 0) return selectedLoopRuns;
    return selectedLoopRuns.map((run) => {
      const row = iterations.find(
        (item) => item.iteration.index === run.index,
      );
      if (!row) return run;
      const existing = run.nodes.find(
        (node) => node.nodeId === selectedNode.id,
      );
      if (existing?.output !== undefined || existing?.error) return run;
      return {
        ...run,
        nodes: [
          ...run.nodes.filter((node) => node.nodeId !== selectedNode.id),
          {
            nodeId: selectedNode.id,
            label: selectedNode.label,
            type: selectedNode.type,
            status: row.status,
            output: row.output,
            error: row.error,
          },
        ],
      };
    });
  }, [
    isLoopBodyNode,
    selectedLoopRuns,
    selectedNode,
    workflowIterationStates,
  ]);
  const selectedLoopRunIndex = useMemo(() => {
    if (!selectedEnclosingLoopId || selectedLoopRuns.length === 0) return null;
    const stored = selectedIterationIndexes[selectedEnclosingLoopId];
    if (
      typeof stored === "number" &&
      selectedLoopRuns.some((run) => run.index === stored)
    ) {
      return stored;
    }
    return selectedLoopRuns[selectedLoopRuns.length - 1]?.index ?? null;
  }, [
    selectedEnclosingLoopId,
    selectedIterationIndexes,
    selectedLoopRuns,
  ]);

  const selectedNodeExecutionFields = useMemo((): ExecutionField[] => {
    if (!selectedNode) return [];
    const { inputs, outputs } = getNodePortFields(
      selectedNode.type,
      selectedNode.config,
    );
    const portFields = selectedNode.type === "entry" ? outputs : inputs;
    const drafts = executionInputDrafts[selectedNode.id] ?? {};

    if (selectedNode.type === "entry") {
      const workflowInputs = Array.isArray(selectedNode.config["workflowInputs"])
        ? (selectedNode.config["workflowInputs"] as Array<{
            name?: string;
            default?: string;
          }>)
        : [];
      const defaultByName = Object.fromEntries(
        workflowInputs.map((row) => [
          String(row.name ?? ""),
          String(row.default ?? ""),
        ]),
      );
      return portFields.map((field) => ({
        id: field.id,
        label: field.label,
        type: field.type,
        value: drafts[field.id] ?? defaultByName[field.id] ?? "",
      }));
    }

    const connectedByPort =
      selectedEnclosingLoopId &&
      selectedNode.type !== "loop" &&
      selectedLoopRunIndex !== null &&
      selectedLoopRuns.length > 0
        ? resolveConnectedInputValuesForIteration({
            nodeId: selectedNode.id,
            edges: loopEdges,
            nodes,
            iterationIndex: selectedLoopRunIndex,
            loopRuns: selectedLoopRuns,
            iterationStates: workflowIterationStates,
            workflowNodeStates,
            nodeTestStates,
          })
        : resolveConnectedInputValues({
            nodeId: selectedNode.id,
            edges: loopEdges,
            nodes,
            workflowNodeStates,
            nodeTestStates,
          });

    if (
      selectedEnclosingLoopId &&
      selectedNode.type !== "loop" &&
      selectedLoopRunIndex !== null
    ) {
      const item = loopRunItem(
        selectedLoopRuns.find((run) => run.index === selectedLoopRunIndex),
      );
      if (item !== undefined) {
        for (const edge of loopEdges) {
          if (edge.to !== selectedNode.id) continue;
          const source = nodes.find((node) => node.id === edge.from);
          if (source?.type !== "loop" || !isLoopIterationPort(edge.fromPort)) {
            continue;
          }
          connectedByPort[edge.toPort ?? "default"] = item;
        }
      }
    }

    return portFields.map((field) => {
      const connected = connectedByPort[field.id];
      const fallback =
        connected !== undefined
          ? formatExecutionFieldValue(connected)
          : field.type === "list"
            ? "[]"
            : "";
      const draft = drafts[field.id];
      const draftLooksTruncated =
        typeof draft === "string" &&
        (draft.includes('"truncated": true') ||
          draft.includes('"preview"') ||
          (draft.includes('"runs"') && draft.includes('"total"')));
      return {
        id: field.id,
        label: field.label,
        type: field.type,
        value: draftLooksTruncated ? fallback : (draft ?? fallback),
      };
    });
  }, [
    executionInputDrafts,
    loopEdges,
    nodeTestStates,
    nodes,
    selectedEnclosingLoopId,
    selectedLoopRunIndex,
    selectedLoopRuns,
    selectedNode,
    workflowIterationStates,
    workflowNodeStates,
  ]);

  function setSelectedLoopRunIndex(index: number) {
    if (!selectedEnclosingLoopId) return;
    setSelectedIterationIndexes((current) => ({
      ...current,
      [selectedEnclosingLoopId]: index,
    }));
    if (selectedNodeId) {
      setExecutionInputDrafts((current) => {
        if (!current[selectedNodeId]) return current;
        const { [selectedNodeId]: _removed, ...rest } = current;
        return rest;
      });
    }
  }
  const selectedVariableCatalog = useMemo(() => {
    if (!selectedNode) return [];
    const inputVars = buildInputVariableCatalog(selectedNodeExecutionFields);
    const upstream = edges
      .filter((edge) => edge.to === selectedNode.id)
      .map((edge) => {
        const source = nodes.find((node) => node.id === edge.from);
        const fromPort = edge.fromPort ?? "default";
        const workflowState = workflowNodeStates[edge.from];
        const testState = nodeTestStates[edge.from];
        const output =
          workflowState?.outputs?.[fromPort] ??
          (fromPort === "default" ? workflowState?.output : undefined) ??
          (fromPort === "default" ? testState?.output : undefined) ??
          (testState?.output &&
          typeof testState.output === "object" &&
          !Array.isArray(testState.output) &&
          fromPort in (testState.output as Record<string, unknown>)
            ? (testState.output as Record<string, unknown>)[fromPort]
            : undefined);
        return {
          label: source?.label ?? edge.from,
          output,
        };
      });
    const upstreamVars = buildUpstreamVariableCatalog(upstream);
    const seen = new Set(inputVars.map((item) => item.path));
    return [
      ...inputVars,
      ...upstreamVars.filter((item) => !seen.has(item.path)),
    ];
  }, [
    edges,
    nodeTestStates,
    nodes,
    selectedNode,
    selectedNodeExecutionFields,
    workflowNodeStates,
  ]);

  function insertConfigVariable(
    key: string,
    current: string,
    token: string,
    mode: "template" | "path" = "template",
  ) {
    if (!selectedNode) return;
    const next =
      mode === "path" && current.trim().length === 0
        ? token
        : insertAtCaret(current, token).next;
    updateNodeConfig(selectedNode.id, {
      ...selectedNode.config,
      [key]: next,
    });
  }

  const failedWorkflowNodeIds = new Set(
    Object.entries(workflowNodeStates)
      .filter(([, state]) => state?.status === "error")
      .map(([nodeId]) => nodeId),
  );
  const pipelineNameById = useMemo(
    () => new Map(pipelineRows.map((pipeline) => [pipeline.id, pipeline.name])),
    [pipelineRows],
  );

  async function createWorkflow() {
    const name = "Untitled workflow";
    const entryNode: CanvasNode = {
      id: `entry-${Date.now()}`,
      type: "entry",
      label: "Entry point",
      x: 120,
      y: 160,
      config: defaultConfig("entry"),
    };
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const pipeline = await createEvalPipeline({
        projectId: defaultProjectId,
        name,
        description: "No-code visual pipeline created from the evals canvas.",
        nodes: [entryNode],
        edges: [],
      });
      setPipelineName(pipeline.name);
      setProjectId(pipeline.projectId);
      setNodes(pipelineToCanvasNodes(pipeline));
      setEdges(normalizeLoopEdges(pipeline.nodes, pipeline.edges));
      setSelectedNodeId(pipeline.nodes[0]?.id ?? null);
      setConnectionDraft(null);
      setHoveredInputPort(null);
      setCreatedPipeline(pipeline);
      setPipelineRows((current) => [
        pipeline,
        ...current.filter((item) => item.id !== pipeline.id),
      ]);
      setRunResult(null);
      setStatus("Workflow created.");
      setError(null);
      setNodeTestStates({});
      setWorkflowNodeStates({});
      setWorkflowIterationStates({});
      setSelectedIterationIndexes({});
      setExecutionLogs([]);
      setWorkspaceView("editor");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workflow.");
    } finally {
      setSaving(false);
    }
  }

  function resetEditor() {
    setPipelineName("Untitled workflow");
    setProjectId(defaultProjectId);
    setNodes([]);
    setEdges([]);
    setSelectedNodeId(null);
    setConnectionDraft(null);
    setHoveredInputPort(null);
    setCreatedPipeline(null);
    setRunResult(null);
    setStatus(null);
    setError(null);
    setNodeTestStates({});
    setWorkflowNodeStates({});
    setWorkflowIterationStates({});
    setSelectedIterationIndexes({});
    setExecutionLogs([]);
    setWorkspaceView("editor");
  }

  function openPipeline(pipeline: EvalPipeline) {
    setPipelineName(pipeline.name);
    setProjectId(pipeline.projectId);
    setNodes(pipelineToCanvasNodes(pipeline));
    setEdges(normalizeLoopEdges(pipeline.nodes, pipeline.edges));
    setSelectedNodeId(null);
    setConnectionDraft(null);
    setHoveredInputPort(null);
    setCreatedPipeline(pipeline);
    setRunResult(null);
    setStatus(null);
    setError(null);
    setNodeTestStates({});
    setWorkflowNodeStates({});
    setWorkflowIterationStates({});
    setSelectedIterationIndexes({});
    setExecutionLogs([]);
    setWorkspaceView("editor");
  }

  function updatePipelineMeta(
    pipelineId: string,
    update: Partial<NonNullable<PipelineListMeta[string]>>,
  ) {
    setPipelineMeta((current) => ({
      ...current,
      [pipelineId]: { ...current[pipelineId], ...update },
    }));
  }

  async function renamePipeline(pipeline: EvalPipeline) {
    const name = window.prompt("Workflow name", pipeline.name)?.trim();
    if (!name || name === pipeline.name) return;
    try {
      const updated = await updateEvalPipeline(pipeline.id, { name });
      setPipelineRows((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      if (createdPipeline?.id === updated.id) {
        setCreatedPipeline(updated);
        setPipelineName(updated.name);
      }
    } catch (renameError) {
      setError(
        renameError instanceof Error
          ? renameError.message
          : "Failed to rename workflow.",
      );
    }
  }

  async function duplicatePipeline(pipeline: EvalPipeline) {
    try {
      const duplicate = await createEvalPipeline({
        projectId: pipeline.projectId,
        name: `${pipeline.name} copy`,
        description: pipeline.description,
        nodes: pipeline.nodes,
        edges: pipeline.edges,
      });
      setPipelineRows((current) => [duplicate, ...current]);
      setPipelineMeta((current) => ({
        ...current,
        [duplicate.id]: {
          active: false,
          tags: current[pipeline.id]?.tags ?? [],
        },
      }));
    } catch (duplicateError) {
      setError(
        duplicateError instanceof Error
          ? duplicateError.message
          : "Failed to duplicate workflow.",
      );
    }
  }

  function hidePipeline(pipeline: EvalPipeline) {
    if (!window.confirm(`Remove "${pipeline.name}" from this workspace list?`)) {
      return;
    }
    updatePipelineMeta(pipeline.id, { hidden: true });
    setPipelineMenuId(null);
  }

  async function openExecutions(pipeline?: EvalPipeline) {
    if (pipeline) {
      openPipeline(pipeline);
    }
    setWorkspaceView("executions");
    const operationId = startOperation({
      title: "Loading executions",
      label: "Executions",
    });
    setLoadingExecutions(true);
    setError(null);
    try {
      const rows = await fetchEvalPipelineRuns(pipeline?.id);
      setExecutionRows(rows);
      setSelectedExecutionRunId((current) =>
        current && rows.some((row) => row.runId === current)
          ? current
          : rows[0]?.runId ?? null,
      );
      finishOperation(operationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load executions.");
      setExecutionRows([]);
      setSelectedExecutionRunId(null);
      failOperation(operationId, "Executions could not be loaded.");
    } finally {
      setLoadingExecutions(false);
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (!selectedNodeId || executionPanelOpen) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      deleteNode(selectedNodeId);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [executionPanelOpen, selectedNodeId]);

  useEffect(() => {
    if (workspaceView !== "executions" || !selectedExecutionRunId) return;
    const selected = executionRows.find(
      (run) => run.runId === selectedExecutionRunId,
    );
    if (selected?.pipelineSnapshot || selected?.nodeExecutions) return;

    let cancelled = false;
    setLoadingExecutionDetail(true);
    void fetchEvalPipelineRun(selectedExecutionRunId)
      .then((run) => {
        if (cancelled) return;
        setExecutionRows((current) =>
          current.map((row) => (row.runId === run.runId ? run : row)),
        );
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load execution details.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingExecutionDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [executionRows, selectedExecutionRunId, workspaceView]);

  function appendLog(message: string, level: ExecutionLog["level"] = "info") {
    setExecutionLogs((current) => [
      ...current.slice(-499),
      {
        id: `${Date.now()}-${current.length}`,
        at: new Date().toLocaleTimeString(),
        level,
        message,
      },
    ]);
  }

  function setWorkflowNodeState(nodeId: string, state: WorkflowNodeState) {
    setWorkflowNodeStates((current) => ({
      ...current,
      [nodeId]: {
        ...current[nodeId],
        ...state,
        outputs: {
          ...current[nodeId]?.outputs,
          ...state.outputs,
        },
      },
    }));
  }

  function setWorkflowIterationState(
    nodeId: string,
    state: WorkflowIterationState,
  ) {
    setWorkflowIterationStates((current) => {
      const currentRows = current[nodeId] ?? [];
      const existing = currentRows.find(
        (row) => row.iteration.index === state.iteration.index,
      );
      const nextRow: WorkflowIterationState = {
        ...existing,
        ...state,
        outputs: {
          ...existing?.outputs,
          ...state.outputs,
        },
      };
      const nextRows = [
        ...currentRows
          .filter((row) => row.iteration.index !== state.iteration.index)
          .slice(-199),
        nextRow,
      ].sort((a, b) => a.iteration.index - b.iteration.index);
      return {
        ...current,
        [nodeId]: nextRows,
      };
    });
    setSelectedIterationIndexes((current) =>
      current[nodeId] === undefined
        ? { ...current, [nodeId]: state.iteration.index }
        : current,
    );
  }

  function markWorkflowNodeFailed(
    nodeId: string,
    errorMessage: string,
  ) {
    setWorkflowNodeStates((current) => {
      return {
        ...current,
        [nodeId]: {
          ...current[nodeId],
          status: "error",
          error: errorMessage,
        },
      };
    });
  }

  function upstreamNodeOutputs(nodeId: string) {
    return edges
      .filter((edge) => edge.to === nodeId)
      .map((edge) => {
        const node = nodes.find((item) => item.id === edge.from);
        const state = workflowNodeStates[edge.from] ?? nodeTestStates[edge.from];
        const output =
          workflowNodeStates[edge.from]?.outputs?.[edge.fromPort ?? "default"] ??
          state?.output;
        return {
          edgeId: edge.id,
          node,
          state: state
            ? {
                ...state,
                ...(output !== undefined
                  ? { output: normalizeNodeInputPreview(output) }
                  : {}),
              }
            : state,
        };
      });
  }

  function evaluationOutputs() {
    const rows: Array<{
      id: string;
      label: string;
      output: {
        score: number;
        passed: boolean;
        metrics?: unknown[];
        caseId?: string;
      };
    }> = [];

    for (const node of nodes) {
      const state = workflowNodeStates[node.id];
      const candidates = [
        state?.output,
        state?.outputs?.default,
        state?.outputs?.done,
        state?.outputs?.loop,
      ];
      for (const candidate of candidates) {
        if (isEvaluationOutput(candidate)) {
          rows.push({
            id: `${node.id}-${rows.length}`,
            label: node.label,
            output: candidate,
          });
        }
        const record = objectRecord(normalizeJsonValue(candidate));
        const results = record?.["results"];
        if (Array.isArray(results)) {
          results.forEach((result, index) => {
            if (!isEvaluationOutput(result)) return;
            rows.push({
              id: `${node.id}-${index}-${rows.length}`,
              label: node.label,
              output: result,
            });
          });
        }
      }
    }

    return rows;
  }

  function selectedBenchmarkDefinition(node: CanvasNode) {
    const benchmarkId = node.config["benchmarkId"];
    return typeof benchmarkId === "string"
      ? benchmarkRows.find((benchmark) => benchmark.id === benchmarkId)
      : undefined;
  }

  function csvValues(value: unknown) {
    if (Array.isArray(value)) {
      return value.filter((item): item is string => typeof item === "string");
    }
    if (typeof value !== "string") return [];
    return value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function benchmarkImportFilters(
    node: CanvasNode,
    benchmark: EvalBenchmarkDefinition,
  ): BenchmarkImportFilters {
    const split =
      typeof node.config["split"] === "string" && node.config["split"].length > 0
        ? node.config["split"]
        : benchmark.defaultSplit;
    const requestBody: Record<string, unknown> = { split };
    const labelParts = [split];

    for (const filter of benchmark.filters ?? []) {
      if (filter.id === "split") continue;
      const value = node.config[filter.id];
      if (filter.type === "text") {
        if (filter.requestKey === "limit") {
          const limit = Number(value);
          if (Number.isFinite(limit) && limit > 0) {
            requestBody[filter.requestKey] = Math.floor(limit);
            labelParts.push(`limit-${Math.floor(limit)}`);
          }
          continue;
        }
        const values = csvValues(value);
        if (values.length === 0) continue;
        requestBody[filter.requestKey] = values;
        labelParts.push(values.join("+"));
        continue;
      }
      if (typeof value !== "string" || value.length === 0 || value === "all") {
        continue;
      }
      if (filter.requestKey === "tasks") {
        requestBody[filter.requestKey] = [value];
      } else {
        requestBody[filter.requestKey] = value;
      }
      labelParts.push(value);
    }

    return { split, requestBody, labelParts };
  }

  function benchmarkImportRequestIsCurrent(
    node: CanvasNode,
    benchmark: EvalBenchmarkDefinition,
  ) {
    return (
      JSON.stringify(node.config["importRequest"] ?? null) ===
      JSON.stringify(benchmarkImportFilters(node, benchmark).requestBody)
    );
  }

  async function importBackendBenchmarkDataset(
    nodeList: CanvasNode[],
    benchmarkNode: CanvasNode,
  ) {
    const benchmark = selectedBenchmarkDefinition(benchmarkNode);
    if (!benchmark) {
      throw new Error("Select a benchmark.");
    }

    const filters = benchmarkImportFilters(benchmarkNode, benchmark);
    const datasetName = `benchmark-${benchmark.id}-${filters.labelParts.join("-")}`;
    setStatus(`Importing ${benchmark.name} benchmark...`);
    appendLog(`Importing ${benchmark.name} into ${datasetName}.`);
    const imported = await importEvalBenchmark(
      benchmark.id,
      {
        projectId: projectId.trim() || "qwery-core",
        datasetName,
        appendBenchmarkFile: true,
        ...filters.requestBody,
      },
      (event) => {
        const label = event.label?.trim();
        if (!label) return;
        const pct =
          typeof event.percent === "number"
            ? ` ${Math.round(event.percent)}%`
            : "";
        setStatus(`Importing ${benchmark.name}:${pct} ${label}`);
      },
    );
    appendLog(
      `Imported ${imported.imported} rows from ${benchmark.name}.`,
      "success",
    );

    const nextNodes = nodeList.map((node) =>
      node.id === benchmarkNode.id
        ? {
            ...node,
            label: imported.dataset.name,
            config: {
              ...node.config,
              datasetId: imported.dataset.id,
              importedDatasetName: imported.dataset.name,
              importedRows: imported.imported,
              importRequest: filters.requestBody,
            },
          }
        : node,
    );
    setNodes(nextNodes);
    return { nodes: nextNodes, datasetId: imported.dataset.id };
  }

  function canvasPointFromClient(clientX: number, clientY: number) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left + canvas.scrollLeft) / canvasZoom,
      y: (clientY - rect.top + canvas.scrollTop) / canvasZoom,
    };
  }

  function beginConnection(
    nodeId: string,
    portId: string,
    event: MouseEvent<Element>,
  ) {
    event.preventDefault();
    event.stopPropagation();
    const node = nodes.find((item) => item.id === nodeId);
    if (!node) return;
    const point = canvasPointFromClient(event.clientX, event.clientY);
    setConnectionDraft({
      fromNodeId: nodeId,
      fromPort: portId,
      x1: node.x + WORKFLOW_NODE_WIDTH,
      y1: getOutputPortY(node.y, node.type, portId, node.config),
      x2: point.x,
      y2: point.y,
    });
    setHoveredInputPort(null);
  }

  function cancelConnection() {
    setConnectionDraft(null);
    setHoveredInputPort(null);
  }

  const hoveredInputPortRef = useRef(hoveredInputPort);
  hoveredInputPortRef.current = hoveredInputPort;

  useEffect(() => {
    if (!connectionDraft) return;

    const onMove = (event: globalThis.MouseEvent) => {
      const point = canvasPointFromClient(event.clientX, event.clientY);
      setConnectionDraft((draft) =>
        draft ? { ...draft, x2: point.x, y2: point.y } : null,
      );
    };

    const onUp = () => {
      const target = hoveredInputPortRef.current;
      setConnectionDraft((draft) => {
        if (draft && target) {
          addEdge(draft.fromNodeId, target.nodeId, draft.fromPort, target.portId);
        }
        return null;
      });
      setHoveredInputPort(null);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [connectionDraft, canvasZoom]);

  function addNode(
    type: EvalPipelineNodeType,
    x: number,
    y: number,
    configOverride?: Record<string, unknown>,
    labelOverride?: string,
  ) {
    if (type === "entry" && nodes.some((node) => node.type === "entry")) {
      setError("This workflow already has an entry point.");
      return;
    }
    const id = `${type}-${Date.now()}`;
    const node: CanvasNode = {
      id,
      type,
      label: labelOverride ?? nextLabel(type),
      x,
      y,
      config: configOverride ?? defaultConfig(type),
    };
    setNodes((current) => [...current, node]);
    setSelectedNodeId(id);
    setRunResult(null);
  }

  function applyAgentType(nodeId: string, agentType: AgentType) {
    const config =
      agentType === "code"
        ? defaultCodeAgentConfig()
        : defaultHttpAgentConfig();
    updateNode(nodeId, {
      label: agentType === "code" ? "Code Agent" : "HTTP Agent",
      config,
    });
  }

  function onPaletteDragStart(event: DragEvent, type: EvalPipelineNodeType) {
    event.dataTransfer.setData("application/qwery-node", type);
  }

  function onCanvasDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const existingNodeId = event.dataTransfer.getData(
      "application/qwery-existing-node",
    );
    const rect = canvasRef.current?.getBoundingClientRect();
    const scrollLeft = canvasRef.current?.scrollLeft ?? 0;
    const scrollTop = canvasRef.current?.scrollTop ?? 0;
    const x = Math.max(
      16,
      (event.clientX - (rect?.left ?? 0) + scrollLeft) / canvasZoom - 96,
    );
    const y = Math.max(
      16,
      (event.clientY - (rect?.top ?? 0) + scrollTop) / canvasZoom - 32,
    );

    if (existingNodeId) {
      moveNode(existingNodeId, x, y);
      return;
    }

    const type = event.dataTransfer.getData(
      "application/qwery-node",
    ) as EvalPipelineNodeType;
    if (!type) return;
    addNode(type, x, y);
  }

  function updateNode(nodeId: string, patch: Partial<CanvasNode>) {
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId ? { ...node, ...patch } : node,
      ),
    );
    setRunResult(null);
    setNodeTestStates((current) => {
      const { [nodeId]: _removed, ...rest } = current;
      return rest;
    });
  }

  function moveNode(nodeId: string, x: number, y: number) {
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId ? { ...node, x, y } : node,
      ),
    );
  }

  function updateNodeConfig(nodeId: string, config: Record<string, unknown>) {
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId ? { ...node, config } : node,
      ),
    );
    setRunResult(null);
    setNodeTestStates((current) => {
      const { [nodeId]: _removed, ...rest } = current;
      return rest;
    });
  }

  function deleteNode(nodeId: string) {
    setNodes((current) => current.filter((node) => node.id !== nodeId));
    setEdges((current) =>
      current.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
    );
    setSelectedNodeId((current) => (current === nodeId ? null : current));
    setExecutionPanelOpen(false);
    setConnectionDraft((current) =>
      current?.fromNodeId === nodeId ? null : current,
    );
    setNodeTestStates((current) => {
      const { [nodeId]: _removed, ...rest } = current;
      return rest;
    });
    setWorkflowNodeStates((current) => {
      const { [nodeId]: _removed, ...rest } = current;
      return rest;
    });
    setWorkflowIterationStates((current) => {
      const { [nodeId]: _removed, ...rest } = current;
      return rest;
    });
    setExecutionInputDrafts((current) => {
      const { [nodeId]: _removed, ...rest } = current;
      return rest;
    });
    setRunResult(null);
  }

  function addEdge(
    from: string,
    to: string,
    fromPort = "default",
    toPort?: string,
  ) {
    if (!from || from === to) return;
    const source = nodes.find((node) => node.id === from);
    const resolvedFromPort =
      source?.type === "loop" && (fromPort === "default" || !fromPort)
        ? "loop"
        : fromPort;
    const id = `${from}-${resolvedFromPort}-${to}-${toPort ?? "default"}`;
    setEdges((current) =>
      current.some(
        (edge) =>
          edge.from === from &&
          edge.to === to &&
          (edge.fromPort ?? "default") === resolvedFromPort &&
          (edge.toPort ?? "default") === (toPort ?? "default"),
      )
        ? current
        : [
            ...current,
            {
              id,
              from,
              to,
              fromPort: resolvedFromPort,
              ...(toPort ? { toPort } : {}),
            },
          ],
    );
    setRunResult(null);
  }

  function removeEdge(edgeId: string | undefined) {
    setEdges((current) => current.filter((edge) => edge.id !== edgeId));
    setRunResult(null);
  }

  function startCanvasPan(event: MouseEvent<HTMLDivElement>) {
    if (connectionDraft) return;
    const target = event.target as HTMLElement;
    if (
      event.button !== 0 ||
      target.closest(
        "button,a,input,textarea,select,[draggable='true'],[role='button']",
      )
    ) {
      return;
    }
    setSelectedNodeId(null);
    setExecutionPanelOpen(false);
    panRef.current = {
      active: true,
      x: event.clientX,
      y: event.clientY,
      scrollLeft: event.currentTarget.scrollLeft,
      scrollTop: event.currentTarget.scrollTop,
    };
    event.currentTarget.style.cursor = "grabbing";
  }

  function moveCanvasPan(event: MouseEvent<HTMLDivElement>) {
    const pan = panRef.current;
    if (!pan?.active || !canvasRef.current) return;
    canvasRef.current.scrollLeft = pan.scrollLeft - (event.clientX - pan.x);
    canvasRef.current.scrollTop = pan.scrollTop - (event.clientY - pan.y);
  }

  function stopCanvasPan(event?: MouseEvent<HTMLDivElement>) {
    panRef.current = null;
    if (event?.currentTarget) {
      event.currentTarget.style.cursor = "";
    }
  }

  function validateGraph(nodeList = nodes) {
    if (nodeList.length === 0) throw new Error("Create a workflow first.");
    const runnableNodes = triggerReachableNodes(nodeList, edges);
    if (runnableNodes.length === 0) {
      throw new Error("Connect nodes to the entry point before executing.");
    }
    const datasetNode = resolveDatasetNode(runnableNodes);
    const agentNodes = runnableNodes.filter(
      (node) => node.type === "agent" || node.type === "connector",
    );
    const connectorNode = agentNodes[0];
    const evaluatorNode = runnableNodes.find((node) => node.type === "evaluator");
    const aggregatorNode = runnableNodes.find((node) => node.type === "aggregator");
    const fileReaderNodes = runnableNodes.filter((node) => node.type === "file_reader");

    const hasDatasetId =
      datasetNode &&
      typeof datasetNode.config["datasetId"] === "string" &&
      datasetNode.config["datasetId"].length > 0;
    const hasBackendBenchmark =
      (datasetNode?.type === "benchmark" || datasetNode?.type === "entry") &&
      typeof datasetNode.config["benchmarkId"] === "string";
    if (datasetNode && !hasDatasetId && !hasBackendBenchmark) {
      throw new Error("Configure the entry point dataset or benchmark.");
    }
    for (const agentNode of agentNodes) {
      if (isAwaitingAgentType(agentNode.config)) {
        throw new Error(
          `Choose an agent type for "${agentNode.label}" before running.`,
        );
      }
      const agentType =
        agentNode.config["agentType"] === "code" ? "code" : "http";
      if (agentType === "code") {
        if (
          typeof agentNode.config["code"] !== "string" ||
          agentNode.config["code"].trim().length === 0
        ) {
          throw new Error(
            `Define Python class Code with __call__ for agent "${agentNode.label}".`,
          );
        }
        continue;
      }
      const httpSource =
        agentNode.config["httpSource"] === "inline" ? "inline" : "library";
      if (httpSource === "library") {
        if (typeof agentNode.config["connectorId"] !== "string" || !agentNode.config["connectorId"]) {
          throw new Error(`Select an HTTP agent for "${agentNode.label}".`);
        }
      } else if (
        typeof agentNode.config["url"] !== "string" ||
        agentNode.config["url"].trim().length === 0
      ) {
        throw new Error(`Configure the HTTP URL for agent "${agentNode.label}".`);
      }
      const connector = connectorRows.find(
        (item) => item.id === agentNode.config["connectorId"],
      );
      const payloadVariables = templateVariables(
        payloadTextFromNode(agentNode, connector),
      );
      const invalidVariables = payloadVariables.filter(
        (variable) => !["input", "inputs"].includes(templateRoot(variable)),
      );
      if (invalidVariables.length > 0) {
        throw new Error(
          `Agent payload can only use connected input variables: ${invalidVariables
            .map((variable) => `{{${variable}}}`)
            .join(", ")}.`,
        );
      }
      const hasIncomingConnection = edges.some((edge) => edge.to === agentNode.id);
      if (payloadVariables.length > 0 && !hasIncomingConnection) {
        throw new Error(
          "Connect a previous node before using input variables in the agent payload.",
        );
      }
    }
    if (evaluatorNode && evaluatorMetricCount(evaluatorNode.config) === 0) {
      throw new Error("Configure at least one evaluator metric.");
    }
    const invalidFileReader = fileReaderNodes.find((node) => {
      const fileType = node.config["fileType"];
      const location = node.config["location"];
      return (
        !["csv", "json", "excel"].includes(String(fileType)) ||
        typeof location !== "string" ||
        location.trim().length === 0
      );
    });
    if (invalidFileReader) {
      throw new Error(`Configure the file type and location for "${invalidFileReader.label}".`);
    }

    return {
      datasetNode,
      connectorNode,
      evaluatorNode,
      aggregatorNode,
    };
  }

  function buildApiNodes(nodeList = nodes) {
    return nodeList.map((node) => {
      const isHttpAgent =
        (node.type === "agent" || node.type === "connector") &&
        node.config["agentType"] !== "code";
      if (!isHttpAgent) {
        const {
          payloadTemplateText: _payloadTemplateText,
          headersText: _headersText,
          headerRows: _headerRows,
          ...config
        } = node.config;
        return {
          id: node.id,
          type: node.type,
          label: node.label,
          x: node.x,
          y: node.y,
          config,
        };
      }

      const connector = connectorRows.find(
        (item) => item.id === node.config["connectorId"],
      );
      const payloadTemplate = parseJson(
        payloadTextFromNode(node, connector),
        "Agent payload template",
      );
      let headers: Record<string, string> = {};
      if (Array.isArray(node.config["headerRows"])) {
        for (const row of node.config["headerRows"]) {
          if (!row || typeof row !== "object" || Array.isArray(row)) continue;
          const record = row as Record<string, unknown>;
          const key =
            typeof record["key"] === "string" ? record["key"].trim() : "";
          if (!key) continue;
          headers[key] =
            typeof record["value"] === "string" ? record["value"] : "";
        }
      } else if (typeof node.config["headersText"] === "string") {
        const parsedHeaders = parseJson(
          String(node.config["headersText"]),
          "Agent headers",
        );
        if (
          parsedHeaders &&
          typeof parsedHeaders === "object" &&
          !Array.isArray(parsedHeaders)
        ) {
          headers = parsedHeaders as Record<string, string>;
        }
      } else if (
        node.config["headers"] &&
        typeof node.config["headers"] === "object" &&
        !Array.isArray(node.config["headers"])
      ) {
        headers = { ...(node.config["headers"] as Record<string, string>) };
      }

      const auth = node.config["auth"];
      if (auth && typeof auth === "object" && !Array.isArray(auth)) {
        const authRecord = auth as Record<string, unknown>;
        if (
          authRecord["type"] === "bearer" &&
          typeof authRecord["token"] === "string" &&
          authRecord["token"]
        ) {
          headers["Authorization"] = `Bearer ${authRecord["token"]}`;
        } else if (
          authRecord["type"] === "api_key" &&
          typeof authRecord["value"] === "string" &&
          authRecord["value"]
        ) {
          const headerName =
            typeof authRecord["header"] === "string" && authRecord["header"]
              ? authRecord["header"]
              : "X-API-Key";
          headers[headerName] = authRecord["value"];
        } else if (authRecord["type"] === "basic") {
          const username =
            typeof authRecord["username"] === "string"
              ? authRecord["username"]
              : "";
          const password =
            typeof authRecord["password"] === "string"
              ? authRecord["password"]
              : "";
          headers["Authorization"] =
            `Basic ${btoa(`${username}:${password}`)}`;
        }
      }

      const {
        payloadTemplateText: _payloadTemplateText,
        headersText: _headersText,
        headerRows: _headerRows,
        ...config
      } = node.config;

      return {
        id: node.id,
        type: node.type,
        label: node.label,
        x: node.x,
        y: node.y,
        config: {
          ...config,
          payloadTemplate,
          headers,
        },
      };
    });
  }

  function buildPipelineInput(nodeList = nodes) {
    const graph = validateGraph(nodeList);
    return {
      projectId: projectId.trim() || "default",
      name: pipelineName.trim() || "Untitled pipeline",
      description:
        "No-code visual pipeline created from the evals canvas.",
      nodes: buildApiNodes(nodeList),
      edges: normalizeLoopEdges(nodeList, edges),
      graph,
    };
  }

  async function savePipeline() {
    setSaving(true);
    setError(null);
    setStatus(null);
    appendLog(createdPipeline ? "Saving pipeline definition." : "Creating pipeline definition.");
    try {
      const { graph: _graph, ...input } = buildPipelineInput();
      const pipeline = createdPipeline
        ? await updateEvalPipeline(createdPipeline.id, input)
        : await createEvalPipeline(input);
      setCreatedPipeline(pipeline);
      setPipelineRows((current) => [
        pipeline,
        ...current.filter((item) => item.id !== pipeline.id),
      ]);
      setStatus(createdPipeline ? "Pipeline saved." : "Pipeline created.");
      appendLog(
        `${createdPipeline ? "Saved" : "Created"} pipeline: ${pipeline.name}.`,
        "success",
      );
      return pipeline;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to create pipeline.";
      setError(message);
      appendLog(message, "error");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function prepareNodesForRun() {
    const graph = validateGraph();
    const existingDatasetId = graph.datasetNode?.config["datasetId"];
    const benchmark =
      graph.datasetNode?.type === "benchmark" ||
      graph.datasetNode?.type === "entry"
        ? selectedBenchmarkDefinition(graph.datasetNode)
        : undefined;
    const importedBenchmarkIsCurrent =
      (graph.datasetNode?.type !== "benchmark" &&
        graph.datasetNode?.type !== "entry") ||
      !benchmark ||
      benchmarkImportRequestIsCurrent(graph.datasetNode, benchmark);
    if (
      typeof existingDatasetId === "string" &&
      existingDatasetId.length > 0 &&
      importedBenchmarkIsCurrent
    ) {
      return { nodes, datasetId: existingDatasetId, graph };
    }

    if (
      !graph.datasetNode ||
      (graph.datasetNode.type !== "benchmark" &&
        graph.datasetNode.type !== "entry") ||
      typeof graph.datasetNode.config["benchmarkId"] !== "string"
    ) {
      return { nodes, datasetId: undefined, graph };
    }

    setWorkflowNodeState(graph.datasetNode.id, { status: "running" });
    appendLog(`Running node "${graph.datasetNode.label}".`);
    const imported = await importBackendBenchmarkDataset(nodes, graph.datasetNode);
    setWorkflowNodeState(graph.datasetNode.id, {
      status: "success",
      output: {
        datasetId: imported.datasetId,
        datasetName:
          imported.nodes.find((node) => node.id === graph.datasetNode?.id)
            ?.config["importedDatasetName"] ?? graph.datasetNode.label,
      },
    });
    const nextNodes = imported.nodes;
    return {
      nodes: nextNodes,
      datasetId: imported.datasetId,
      graph: validateGraph(nextNodes),
    };
  }

  async function ensureBackendBenchmarkDataset(
    nodeList: CanvasNode[],
    benchmarkNode: CanvasNode,
  ) {
    const existingDatasetId = benchmarkNode.config["datasetId"];
    const benchmark = selectedBenchmarkDefinition(benchmarkNode);
    if (
      typeof existingDatasetId === "string" &&
      existingDatasetId.length > 0 &&
      benchmark &&
      benchmarkImportRequestIsCurrent(benchmarkNode, benchmark)
    ) {
      return { nodes: nodeList, datasetId: existingDatasetId };
    }

    if (typeof benchmarkNode.config["benchmarkId"] !== "string") {
      return { nodes: nodeList, datasetId: undefined };
    }

    return importBackendBenchmarkDataset(nodeList, benchmarkNode);
  }

  async function testSelectedNode() {
    if (!selectedNode) return;
    testAbortControllerRef.current?.abort();
    const abortController = new AbortController();
    testAbortControllerRef.current = abortController;
    setTestingNodeId(selectedNode.id);
    setError(null);
    setStatus(null);
    appendLog(`Testing node "${selectedNode.label}".`);
    try {
      let testNodes = nodes;
      let datasetId =
        typeof selectedNode.config["datasetId"] === "string"
          ? selectedNode.config["datasetId"]
          : undefined;
      const benchmarkNode = nodes.find((node) => node.type === "benchmark");
      if (benchmarkNode) {
        const prepared = await ensureBackendBenchmarkDataset(nodes, benchmarkNode);
        testNodes = prepared.nodes;
        datasetId = prepared.datasetId ?? datasetId;
      }

      const connectorNode = testNodes.find(
        (node) => node.type === "connector" || node.type === "agent",
      );
      const result = await testEvalPipeline(
        {
          nodes: buildApiNodes(testNodes),
          edges: normalizeLoopEdges(testNodes, edges),
          targetNodeId: selectedNode.id,
          datasetId,
          connectorId:
            typeof connectorNode?.config["connectorId"] === "string"
              ? connectorNode.config["connectorId"]
              : undefined,
        },
        { signal: abortController.signal },
      );
      const nextStates: Record<string, NodeTestState> = {};
      for (const item of result.results) {
        nextStates[item.nodeId] = {
          status: item.status,
          output: item.output,
          error: item.error,
          latencyMs: item.latencyMs,
        };
      }
      setNodeTestStates((current) => ({
        ...current,
        ...nextStates,
      }));
      setStatus(
        result.status === "success"
          ? "Node test completed."
          : "Node test failed.",
      );
      appendLog(
        result.status === "success"
          ? `Node "${selectedNode.label}" test completed.`
          : `Node "${selectedNode.label}" test failed.`,
        result.status === "success" ? "success" : "error",
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setStatus("Node test aborted.");
        appendLog(`Node "${selectedNode.label}" test aborted.`);
        return;
      }
      const message = err instanceof Error ? err.message : "Node test failed.";
      setNodeTestStates((current) => ({
        ...current,
        [selectedNode.id]: {
          status: "error",
          error: message,
          latencyMs: 0,
        },
      }));
      setError(message);
      appendLog(message, "error");
    } finally {
      if (testAbortControllerRef.current === abortController) {
        testAbortControllerRef.current = null;
      }
      setTestingNodeId(null);
    }
  }

  function stopNodeTest() {
    testAbortControllerRef.current?.abort();
    setStatus("Aborting node test...");
    appendLog("Aborting node test.");
  }

  function closeExecutionPanel() {
    setExecutionPanelOpen(false);
  }

  function closeNodeConfig() {
    setSelectedNodeId(null);
    setExecutionPanelOpen(false);
  }

  function updateExecutionInputDraft(
    nodeId: string,
    fieldId: string,
    value: string,
  ) {
    setExecutionInputDrafts((current) => ({
      ...current,
      [nodeId]: {
        ...(current[nodeId] ?? {}),
        [fieldId]: value,
      },
    }));
  }

  function renderSelectedNodeConfigHeader() {
    if (!selectedNode) return null;
    const visual = nodeVisual(selectedNode.type);
    const Icon = nodeIcon(selectedNode.type);
    const showExecutionToggle = selectedNode.type !== "entry";

    return (
      <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
            style={{
              backgroundColor: visual.iconBackground,
              color: visual.accent,
            }}
          >
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold text-gray-900">
              {selectedNode.label}
            </p>
            <p className="truncate text-[11px] text-gray-500">
              {selectedNode.type === "entry"
                ? "entry point"
                : selectedNode.type === "agent" ||
                    selectedNode.type === "connector"
                  ? isAwaitingAgentType(selectedNode.config)
                    ? "choose type"
                    : selectedNode.config["agentType"] === "code"
                      ? "code agent"
                      : "http agent"
                  : selectedNode.type.replaceAll("_", " ")}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {showExecutionToggle ? (
            <button
              type="button"
              onClick={() => setExecutionPanelOpen(true)}
              className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-900"
              aria-label="Open execution panel"
              title="Test with inputs and outputs"
            >
              <PanelsLeftRight className="h-4 w-4" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => deleteNode(selectedNode.id)}
            className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
            aria-label="Delete node"
            title="Delete node"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={closeNodeConfig}
            className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-900"
            aria-label="Close configuration"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  function renderExecutionConfigHeader() {
    if (!selectedNode) return null;
    const visual = nodeVisual(selectedNode.type);
    const Icon = nodeIcon(selectedNode.type);

    return (
      <PipelineExecutionConfigHeader
        label={selectedNode.label}
        subtitle={
          selectedNode.type === "entry"
            ? "entry point"
            : selectedNode.type.replaceAll("_", " ")
        }
        icon={
          <span
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
            style={{
              backgroundColor: visual.iconBackground,
              color: visual.accent,
            }}
          >
            <Icon className="h-4 w-4" />
          </span>
        }
        running={testingNodeId === selectedNode.id}
        onExecute={() => void testSelectedNode()}
        onAbort={stopNodeTest}
        onClose={closeExecutionPanel}
      />
    );
  }

  async function saveAndRunPipeline() {
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    let runnableNodes: CanvasNode[] = [];
    let currentRunningNodeId: string | null = null;
    setRunning(true);
    setError(null);
    setStatus(null);
    setRunResult(null);
    setWorkflowNodeStates({});
    setWorkflowIterationStates({});
    setSelectedIterationIndexes({});
    appendLog("Starting workflow execution.");
    try {
      if (!createdPipeline) {
        throw new Error("Create workflow before executing it.");
      }
      runnableNodes = triggerRunnableNodes(nodes, edges);
      if (runnableNodes.length > 0) {
        currentRunningNodeId = runnableNodes[0].id;
        setWorkflowNodeState(runnableNodes[0].id, { status: "running" });
        appendLog(`Running node "${runnableNodes[0].label}".`);
        if (runnableNodes[0].type === "trigger" || runnableNodes[0].type === "entry") {
          setWorkflowNodeState(runnableNodes[0].id, {
            status: "success",
            output: {
              workflowId: createdPipeline.id,
              workflowName: createdPipeline.name,
              triggeredAt: new Date().toISOString(),
            },
          });
          currentRunningNodeId = null;
        }
      }
      const prepared = await prepareNodesForRun();
      runnableNodes = triggerRunnableNodes(prepared.nodes, edges);
      if (runnableNodes.length === 0) {
        throw new Error("Connect nodes to the entry point before executing.");
      }
      appendLog("Prepared workflow execution.");
      const graph = prepared.graph;
      const { graph: _graph, ...input } = buildPipelineInput(prepared.nodes);
      const pipeline = await updateEvalPipeline(createdPipeline.id, input);
      if (!pipeline) return;
      setCreatedPipeline(pipeline);
      setPipelineRows((current) =>
        current.map((item) => (item.id === pipeline.id ? pipeline : item)),
      );
      appendLog(`Running pipeline "${pipeline.name}".`);
      const result = await runEvalPipelineStream(pipeline.id, {
        ...(prepared.datasetId ? { datasetId: prepared.datasetId } : {}),
        ...(typeof graph.connectorNode?.config["connectorId"] === "string"
          ? { connectorId: graph.connectorNode.config["connectorId"] }
          : {}),
        agentVersion:
          typeof graph.evaluatorNode?.config["agentVersion"] === "string"
            ? graph.evaluatorNode.config["agentVersion"]
            : "visual-pipeline-v1",
        metrics: graph.evaluatorNode
          ? asMetricsByCategory(graph.evaluatorNode.config)
          : { overall: ["string_similarity"] },
      }, (event) => {
        if (event.type === "node") {
          const node = runnableNodes.find((item) => item.id === event.nodeId);
          currentRunningNodeId =
            event.status === "running" ? event.nodeId : currentRunningNodeId;
          setWorkflowNodeState(event.nodeId, {
            status: event.status,
            error: event.error,
            ...(event.output !== undefined ? { output: event.output } : {}),
            ...(event.output !== undefined
              ? {
                  outputs: {
                    [event.port ?? "default"]: event.output,
                  },
                }
              : {}),
            ...(event.exampleId ? { exampleId: event.exampleId } : {}),
            ...(event.iteration ? { iteration: event.iteration } : {}),
          });
          if (event.iteration) {
            setWorkflowIterationState(event.nodeId, {
              status: event.status,
              error: event.error,
              iteration: event.iteration,
              ...(event.output !== undefined ? { output: event.output } : {}),
              ...(event.output !== undefined
                ? {
                    outputs: {
                      [event.port ?? "default"]: event.output,
                    },
                  }
                : {}),
              ...(event.exampleId ? { exampleId: event.exampleId } : {}),
            });
          }
          if (event.status !== "running" && currentRunningNodeId === event.nodeId) {
            currentRunningNodeId = null;
          }
          appendLog(
            event.status === "running"
              ? `Running node "${node?.label ?? event.nodeId}"${
                  event.iteration
                    ? ` (${event.iteration.index + 1}/${event.iteration.total})`
                    : ""
                }.`
              : event.status === "success"
                ? `Node "${node?.label ?? event.nodeId}" succeeded${
                    event.iteration
                      ? ` (${event.iteration.index + 1}/${event.iteration.total})`
                      : ""
                  }.`
                : `Node "${node?.label ?? event.nodeId}" failed: ${event.error ?? "Unknown error"}.`,
            event.status === "error" ? "error" : "info",
          );
          if (event.status === "error") {
            markWorkflowNodeFailed(
              event.nodeId,
              event.error ?? "Workflow node failed.",
            );
          }
        }
      }, { signal: abortController.signal });
      setRunResult(result);
      setWorkflowNodeStates((current) => {
        const next = { ...current };
        for (const node of runnableNodes) {
          if (!next[node.id]) {
            next[node.id] = { status: "success" };
          }
        }
        return next;
      });
      if (result.execution.failed > 0) {
        setStatus(null);
        setError(`Pipeline run failed: ${result.execution.failed} node error(s).`);
      } else {
        setStatus("Pipeline run completed.");
      }
      appendLog(
        `Workflow completed: ${result.execution.passed} passed, ${result.execution.failed} failed.`,
        result.execution.failed > 0 ? "error" : "success",
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setStatus("Pipeline run stopped.");
        appendLog("Workflow run stopped.", "info");
      } else {
        const message = err instanceof Error ? err.message : "Pipeline run failed.";
        if (currentRunningNodeId) {
          markWorkflowNodeFailed(currentRunningNodeId, message);
        }
        setError(message);
        appendLog(message, "error");
      }
    } finally {
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
      }
      setRunning(false);
    }
  }

  function stopPipelineRun() {
    abortControllerRef.current?.abort();
    setStatus("Aborting pipeline run...");
    appendLog("Aborting workflow run.");
  }

  function renderNodeConfig() {
    if (!selectedNode) {
      return (
        <p className="text-sm text-gray-500">
          Select a node to configure its inputs.
        </p>
      );
    }

    if (selectedNode.type === "entry") {
      const options = datasetOptions;
      const benchmarkDefinition = selectedBenchmarkDefinition(selectedNode);
      const selectedOptionValue =
        typeof selectedNode.config["benchmarkOptionId"] === "string"
          ? selectedNode.config["benchmarkOptionId"]
          : typeof selectedNode.config["datasetId"] === "string"
            ? selectedNode.config["datasetId"]
            : "";
      const attachedDataset = options.find(
        (option) => option.id === selectedOptionValue,
      );
      const schemaFields =
        Array.isArray(selectedNode.config["datasetOutputFields"]) &&
        (selectedNode.config["datasetOutputFields"] as Array<{
          id?: string;
          label?: string;
          type?: string;
        }>).length > 0
          ? (selectedNode.config["datasetOutputFields"] as Array<{
              id?: string;
              label?: string;
              type?: string;
            }>)
          : attachedDataset
            ? deriveDatasetOutputFields({ kind: attachedDataset.kind })
            : [];
      const workflowInputs = Array.isArray(selectedNode.config["workflowInputs"])
        ? (selectedNode.config["workflowInputs"] as Array<{
            name?: string;
            type?: string;
            default?: string;
          }>)
        : [{ name: "input", type: "str", default: "" }];

      const editableFields = attachedDataset
        ? schemaFields.map((field, index) => ({
            name: String(field.id ?? field.label ?? `field_${index + 1}`),
            type: String(field.type ?? "str"),
            default: "",
          }))
        : workflowInputs;

      const entryNode = selectedNode;
      function commitEntryFields(
        next: Array<{ name?: string; type?: string; default?: string }>,
      ) {
        if (attachedDataset) {
          updateNodeConfig(entryNode.id, {
            ...entryNode.config,
            datasetOutputFields: next.map((field, index) => {
              const name =
                String(field.name ?? `field_${index + 1}`).trim() ||
                `field_${index + 1}`;
              const type = field.type ?? "str";
              return {
                id: name,
                label: name,
                type:
                  type === "float" ||
                  type === "bool" ||
                  type === "list" ||
                  type === "object"
                    ? type
                    : "str",
              };
            }),
          });
          return;
        }
        updateNodeConfig(entryNode.id, {
          ...entryNode.config,
          workflowInputs: next,
        });
      }

      return (
        <div className="space-y-5">
          <div className="space-y-1">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[13px] font-bold text-gray-950">Inputs</span>
              <button
                type="button"
                onClick={() =>
                  commitEntryFields([
                    ...editableFields,
                    {
                      name: `input_${editableFields.length + 1}`,
                      type: "str",
                      default: "",
                    },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
            <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
              {editableFields.map((input, index) => (
                <div
                  key={`${input.name}-${index}`}
                  className="flex items-center gap-2 px-2.5 py-2"
                >
                  <select
                    value={input.type ?? "str"}
                    onChange={(event) => {
                      commitEntryFields(
                        editableFields.map((row, rowIndex) =>
                          rowIndex === index
                            ? { ...row, type: event.target.value }
                            : row,
                        ),
                      );
                    }}
                    className="h-7 shrink-0 rounded-md border border-gray-200 bg-gray-50 px-1.5 text-[11px] font-medium text-gray-700"
                    aria-label="Input type"
                  >
                    <option value="str">T Text</option>
                    <option value="float"># Number</option>
                    <option value="bool">? Bool</option>
                    <option value="list">:= List</option>
                    <option value="object">{} Object</option>
                  </select>
                  <input
                    value={input.name ?? ""}
                    onChange={(event) => {
                      commitEntryFields(
                        editableFields.map((row, rowIndex) =>
                          rowIndex === index
                            ? { ...row, name: event.target.value }
                            : row,
                        ),
                      );
                    }}
                    placeholder="name"
                    className="w-[110px] shrink-0 border-0 bg-transparent font-mono text-[12px] text-gray-900 outline-none placeholder:text-gray-400"
                  />
                  <span className="shrink-0 text-[12px] text-gray-400">=</span>
                  <input
                    value={input.default ?? ""}
                    onChange={(event) => {
                      if (attachedDataset) return;
                      commitEntryFields(
                        editableFields.map((row, rowIndex) =>
                          rowIndex === index
                            ? { ...row, default: event.target.value }
                            : row,
                        ),
                      );
                    }}
                    readOnly={Boolean(attachedDataset)}
                    placeholder=""
                    className="min-w-0 flex-1 border-0 border-b border-gray-200 bg-transparent pb-0.5 font-mono text-[12px] text-gray-800 outline-none focus:border-gray-400 read-only:border-transparent read-only:text-gray-400"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (editableFields.length <= 1) return;
                      commitEntryFields(
                        editableFields.filter((_, rowIndex) => rowIndex !== index),
                      );
                    }}
                    className="rounded p-0.5 text-gray-300 hover:bg-gray-100 hover:text-gray-600"
                    aria-label="Remove input"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <span className="text-[13px] font-bold text-gray-950">
              Attached dataset
            </span>
            <select
              value={String(selectedOptionValue)}
              onChange={(event) => {
                const dataset = options.find(
                  (option) => option.id === event.target.value,
                );
                const datasetOutputFields = dataset
                  ? deriveDatasetOutputFields({ kind: dataset.kind })
                  : undefined;
                const nextConfig =
                  dataset?.kind === "backend-benchmark"
                    ? {
                        ...selectedNode.config,
                        datasetId: undefined,
                        benchmarkOptionId: dataset.id,
                        benchmarkId: dataset.benchmarkId,
                        split: dataset.split,
                        task: undefined,
                        tableIds: undefined,
                        databaseIds: undefined,
                        difficulty: undefined,
                        source: "entry",
                        datasetOutputFields,
                      }
                    : dataset
                      ? {
                          ...selectedNode.config,
                          datasetId: event.target.value,
                          benchmarkOptionId: undefined,
                          benchmarkId: undefined,
                          task: undefined,
                          split: undefined,
                          source: "entry",
                          datasetOutputFields,
                        }
                      : {
                          ...selectedNode.config,
                          datasetId: undefined,
                          benchmarkOptionId: undefined,
                          benchmarkId: undefined,
                          task: undefined,
                          split: undefined,
                          source: undefined,
                          datasetOutputFields: undefined,
                        };
                updateNode(selectedNode.id, {
                  label: dataset?.name ?? selectedNode.label,
                  config: nextConfig,
                });
                if (dataset?.projectId) setProjectId(dataset.projectId);
              }}
              className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-[13px] text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
            >
              <option value="">Attach...</option>
              {options.map((dataset) => (
                <option
                  key={dataset.id}
                  value={dataset.id}
                  disabled={dataset.stalePath}
                >
                  {dataset.label}
                </option>
              ))}
            </select>
          </div>

          <label className="space-y-1.5">
            <span className="text-[13px] font-bold text-gray-950">Name</span>
            <Input
              value={selectedNode.label}
              onChange={(event) =>
                updateNode(selectedNode.id, { label: event.target.value })
              }
            />
          </label>

          {benchmarkDefinition ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {(benchmarkDefinition.filters ?? []).map((filter) => {
                const value =
                  filter.id === "split"
                    ? String(selectedNode.config["split"] ?? filter.defaultValue ?? "")
                    : String(selectedNode.config[filter.id] ?? "");
                if (filter.type === "text") {
                  return (
                    <label key={filter.id} className="space-y-1.5">
                      <span className="text-sm font-medium text-gray-700">
                        {filter.label}
                      </span>
                      <Input
                        value={value}
                        placeholder={filter.placeholder}
                        onChange={(event) =>
                          updateNode(selectedNode.id, {
                            config: {
                              ...selectedNode.config,
                              [filter.id]: event.target.value,
                              datasetId: undefined,
                              importedDatasetName: undefined,
                              importedRows: undefined,
                              importRequest: undefined,
                            },
                          })
                        }
                      />
                    </label>
                  );
                }
                return (
                  <label key={filter.id} className="space-y-1.5">
                    <span className="text-sm font-medium text-gray-700">
                      {filter.label}
                    </span>
                    <select
                      value={value}
                      onChange={(event) =>
                        updateNode(selectedNode.id, {
                          config: {
                            ...selectedNode.config,
                            [filter.id]: event.target.value,
                            datasetId: undefined,
                            importedDatasetName: undefined,
                            importedRows: undefined,
                            importRequest: undefined,
                          },
                        })
                      }
                      className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
                    >
                      {filter.id !== "split" ? (
                        <option value="">{filter.placeholder ?? "All"}</option>
                      ) : null}
                      {(filter.options ?? []).map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
          ) : null}
        </div>
      );
    }

    if (selectedNode.type === "dataset" || selectedNode.type === "benchmark") {
      const options = datasetOptions.filter((dataset) =>
        selectedNode.type === "benchmark"
          ? dataset.kind === "benchmark" || dataset.kind === "backend-benchmark"
          : dataset.kind === "dataset",
      );
      const benchmarkDefinition =
        selectedNode.type === "benchmark"
          ? selectedBenchmarkDefinition(selectedNode)
          : undefined;
      const selectedOptionValue =
        typeof selectedNode.config["benchmarkOptionId"] === "string"
            ? selectedNode.config["benchmarkOptionId"]
            : typeof selectedNode.config["datasetId"] === "string"
              ? selectedNode.config["datasetId"]
              : "";
      return (
        <div className="space-y-4">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">Label</span>
            <Input
              value={selectedNode.label}
              onChange={(event) =>
                updateNode(selectedNode.id, { label: event.target.value })
              }
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">
              {selectedNode.type === "benchmark" ? "Benchmark" : "Dataset"}
            </span>
            <select
              value={String(selectedOptionValue)}
              onChange={(event) => {
                const dataset = options.find(
                  (option) => option.id === event.target.value,
                );
                const nextConfig =
                  dataset?.kind === "backend-benchmark"
                    ? {
                        ...selectedNode.config,
                        datasetId: undefined,
                        benchmarkOptionId: dataset.id,
                        benchmarkId: dataset.benchmarkId,
                        split: dataset.split,
                        task: undefined,
                        tableIds: undefined,
                        databaseIds: undefined,
                        difficulty: undefined,
                        source: selectedNode.type,
                      }
                    : {
                        ...selectedNode.config,
                        datasetId: event.target.value,
                        benchmarkOptionId: undefined,
                        benchmarkId: undefined,
                        task: undefined,
                        split: undefined,
                        source: selectedNode.type,
                      };
                updateNode(selectedNode.id, {
                  label: dataset?.name ?? selectedNode.label,
                  config: nextConfig,
                });
                if (dataset?.projectId) setProjectId(dataset.projectId);
              }}
              className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
            >
              <option value="">Select</option>
              {options.map((dataset) => (
                <option
                  key={dataset.id}
                  value={dataset.id}
                  disabled={dataset.stalePath}
                >
                  {dataset.label}
                </option>
              ))}
            </select>
          </label>
          {benchmarkDefinition ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {(benchmarkDefinition.filters ?? []).map((filter) => {
                const value =
                  filter.id === "split"
                    ? String(selectedNode.config["split"] ?? filter.defaultValue ?? "")
                    : String(selectedNode.config[filter.id] ?? "");
                if (filter.type === "text") {
                  return (
                    <label key={filter.id} className="space-y-1.5">
                      <span className="text-sm font-medium text-gray-700">
                        {filter.label}
                      </span>
                      <Input
                        value={value}
                        placeholder={filter.placeholder}
                        onChange={(event) =>
                          updateNode(selectedNode.id, {
                            config: {
                              ...selectedNode.config,
                              [filter.id]: event.target.value,
                              datasetId: undefined,
                              importedDatasetName: undefined,
                              importedRows: undefined,
                              importRequest: undefined,
                            },
                          })
                        }
                      />
                    </label>
                  );
                }
                return (
                  <label key={filter.id} className="space-y-1.5">
                    <span className="text-sm font-medium text-gray-700">
                      {filter.label}
                    </span>
                    <select
                      value={value}
                      onChange={(event) =>
                        updateNode(selectedNode.id, {
                          config: {
                            ...selectedNode.config,
                            [filter.id]: event.target.value,
                            datasetId: undefined,
                            importedDatasetName: undefined,
                            importedRows: undefined,
                            importRequest: undefined,
                          },
                        })
                      }
                      className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
                    >
                      {filter.id !== "split" ? (
                        <option value="">{filter.placeholder ?? "All"}</option>
                      ) : null}
                      {(filter.options ?? []).map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
          ) : null}
          {selectedOptionValue ? (
            <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-xs leading-5 text-gray-600">
              {(() => {
                const dataset = options.find(
                  (option) => option.id === selectedOptionValue,
                );
                if (!dataset) return "Dataset details unavailable.";
                if (dataset.kind === "backend-benchmark") {
                  return (
                    <>
                      <p>
                        Source: <code>backend benchmark</code>
                      </p>
                      <p>
                        Benchmark: <code>{dataset.benchmarkId}</code>
                      </p>
                      <p>
                        Run behavior: <code>auto-import before execution</code>
                      </p>
                    </>
                  );
                }
                return (
                  <>
                    <p>
                      Project: <code>{dataset.projectId}</code>
                    </p>
                    {dataset.rowCount !== undefined ? (
                      <p>
                        Rows: <code>{dataset.rowCount}</code>
                      </p>
                    ) : null}
                    {dataset.datasourceRoot ? (
                      <p className="break-all">
                        Root: <code>{dataset.datasourceRoot}</code>
                      </p>
                    ) : null}
                  </>
                );
              })()}
            </div>
          ) : null}
        </div>
      );
    }

    if (selectedNode.type === "trigger") {
      return (
        <div className="space-y-4">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">Name</span>
            <Input
              value={selectedNode.label}
              onChange={(event) =>
                updateNode(selectedNode.id, { label: event.target.value })
              }
            />
          </label>
          <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-sm text-gray-600">
            Trigger nodes start workflow execution and provide a small trigger
            payload to connected nodes.
          </div>
        </div>
      );
    }

    if (selectedNode.type === "loop") {
      return (
        <div className="space-y-4">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">Name</span>
            <Input
              value={selectedNode.label}
              onChange={(event) =>
                updateNode(selectedNode.id, { label: event.target.value })
              }
            />
          </label>
          <VariableField
            label="Items path"
            variables={selectedVariableCatalog}
            mode="path"
            onInsert={(token) =>
              insertConfigVariable(
                "itemsPath",
                String(selectedNode.config["itemsPath"] ?? "input.cases"),
                token,
                "path",
              )
            }
          >
            <Input
              value={String(selectedNode.config["itemsPath"] ?? "input.cases")}
              onChange={(event) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  itemsPath: event.target.value,
                })
              }
              {...variableDropProps({
                value: String(selectedNode.config["itemsPath"] ?? "input.cases"),
                mode: "path",
                onChange: (next) =>
                  updateNodeConfig(selectedNode.id, {
                    ...selectedNode.config,
                    itemsPath: next,
                  }),
              })}
              placeholder="input.cases"
            />
          </VariableField>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">
              Max items
            </span>
            <Input
              type="number"
              min={0}
              value={String(selectedNode.config["maxItems"] ?? 0)}
              onChange={(event) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  maxItems: Number(event.target.value),
                })
              }
            />
          </label>
          <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-sm text-gray-600">
            Use the loop output for per-case nodes and the done output for
            aggregation.
          </div>
        </div>
      );
    }

    if (selectedNode.type === "agent" || selectedNode.type === "connector") {
      if (isAwaitingAgentType(selectedNode.config)) {
        return (
          <AgentTypePickerPanel
            onSelect={(agentType) => applyAgentType(selectedNode.id, agentType)}
          />
        );
      }
      const agentConfig =
        selectedNode.type === "connector"
          ? {
              ...selectedNode.config,
              agentType: selectedNode.config["agentType"] ?? "http",
              httpSource:
                selectedNode.config["httpSource"] ??
                (selectedNode.config["connectorId"] ? "library" : "inline"),
            }
          : selectedNode.config;
      return (
        <PipelineAgentConfig
          label={selectedNode.label}
          config={agentConfig}
          connectors={connectorRows}
          variables={selectedVariableCatalog}
          onLabelChange={(next) =>
            updateNode(selectedNode.id, { label: next })
          }
          onConfigChange={(next) => updateNodeConfig(selectedNode.id, next)}
          onLabelAndConfigChange={(nextLabel, nextConfig) =>
            updateNode(selectedNode.id, {
              label: nextLabel,
              config: nextConfig,
            })
          }
          variableDropProps={variableDropProps}
          insertVariable={insertConfigVariable}
        />
      );
    }

    if (selectedNode.type === "file_reader") {
      const fileType = String(selectedNode.config["fileType"] ?? "csv");
      return (
        <div className="space-y-4">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">Name</span>
            <Input
              value={selectedNode.label}
              onChange={(event) =>
                updateNode(selectedNode.id, { label: event.target.value })
              }
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">File type</span>
            <select
              value={fileType}
              onChange={(event) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  fileType: event.target.value,
                })
              }
              className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
            >
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
              <option value="excel">Excel</option>
            </select>
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">
              File path or URL
            </span>
            <Input
              value={String(selectedNode.config["location"] ?? "")}
              onChange={(event) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  location: event.target.value,
                })
              }
              placeholder={
                fileType === "excel"
                  ? "C:\\data\\examples.xlsx or https://..."
                  : `C:\\data\\examples.${fileType} or https://...`
              }
            />
            <span className="block text-xs leading-5 text-gray-500">
              Local paths are resolved on the Qwery Eval server. URLs must use
              HTTP or HTTPS.
            </span>
          </label>
          {fileType === "csv" ? (
            <>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-gray-700">
                  Delimiter
                </span>
                <Input
                  value={String(selectedNode.config["delimiter"] ?? ",")}
                  maxLength={1}
                  onChange={(event) =>
                    updateNodeConfig(selectedNode.id, {
                      ...selectedNode.config,
                      delimiter: event.target.value,
                    })
                  }
                />
              </label>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={selectedNode.config["hasHeader"] !== false}
                  onChange={(event) =>
                    updateNodeConfig(selectedNode.id, {
                      ...selectedNode.config,
                      hasHeader: event.target.checked,
                    })
                  }
                  className="h-4 w-4 rounded border-gray-300"
                />
                First row contains column names
              </label>
            </>
          ) : null}
          {fileType === "excel" ? (
            <label className="space-y-1.5">
              <span className="text-sm font-medium text-gray-700">
                Sheet name
              </span>
              <Input
                value={String(selectedNode.config["sheetName"] ?? "")}
                onChange={(event) =>
                  updateNodeConfig(selectedNode.id, {
                    ...selectedNode.config,
                    sheetName: event.target.value,
                  })
                }
                placeholder="Optional, defaults to the first sheet"
              />
            </label>
          ) : null}
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">
              Maximum rows
            </span>
            <Input
              type="number"
              min={1}
              max={100000}
              value={Number(selectedNode.config["maxRows"] ?? 10000)}
              onChange={(event) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  maxRows: Math.max(1, Number(event.target.value) || 1),
                })
              }
            />
          </label>
          <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-xs leading-5 text-gray-600">
            Output includes <code>rows</code>, <code>columns</code>,{" "}
            <code>rowCount</code>, and <code>source</code>. To process every row,
            connect a Loop node and set its items path to <code>input.rows</code>.
          </div>
        </div>
      );
    }

    if (selectedNode.type === "code") {
      const language = normalizeCodeLanguage(selectedNode.config["language"]);
      const code = String(selectedNode.config["code"] ?? "");
      return (
        <div className="space-y-4">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">Name</span>
            <Input
              value={selectedNode.label}
              onChange={(event) =>
                updateNode(selectedNode.id, { label: event.target.value })
              }
            />
          </label>
          <div className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">Code</span>
            <PipelineCodeEditor
              code={code}
              language={language}
              variables={selectedVariableCatalog}
              onCodeChange={(next) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  language,
                  code: next,
                })
              }
              onLanguageChange={(nextLanguage) => {
                const nextCode =
                  code.trim().length === 0 ||
                  code === defaultCodeForLanguage(language)
                    ? defaultCodeForLanguage(nextLanguage)
                    : code;
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  language: nextLanguage,
                  code: nextCode,
                });
              }}
            />
          </div>
          <p className="text-[12px] leading-5 text-gray-500">
            {language === "python"
              ? "Python receives `input` and must set `output` to a dict/list/value."
              : "TypeScript is an async function body: use `input` and `return` an object."}
          </p>
        </div>
      );
    }

    if (selectedNode.type === "evaluator") {
      const metricsByCategory = asMetricsByCategory(selectedNode.config);
      return (
        <div className="space-y-4">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">Label</span>
            <Input
              value={selectedNode.label}
              onChange={(event) =>
                updateNode(selectedNode.id, { label: event.target.value })
              }
            />
          </label>
          <VariableField
            label="Generated output path"
            variables={selectedVariableCatalog}
            mode="path"
            onInsert={(token) =>
              insertConfigVariable(
                "outputPath",
                String(selectedNode.config["outputPath"] ?? ""),
                token,
                "path",
              )
            }
          >
            <Input
              value={String(selectedNode.config["outputPath"] ?? "")}
              onChange={(event) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  outputPath: event.target.value,
                })
              }
              {...variableDropProps({
                value: String(selectedNode.config["outputPath"] ?? ""),
                mode: "path",
                onChange: (next) =>
                  updateNodeConfig(selectedNode.id, {
                    ...selectedNode.config,
                    outputPath: next,
                  }),
              })}
              placeholder="input.answer"
            />
          </VariableField>
          <VariableField
            label="Golden path"
            variables={selectedVariableCatalog}
            mode="path"
            onInsert={(token) =>
              insertConfigVariable(
                "groundTruthPath",
                String(
                  selectedNode.config["groundTruthPath"] ?? "case.groundTruth",
                ),
                token,
                "path",
              )
            }
          >
            <Input
              value={String(selectedNode.config["groundTruthPath"] ?? "case.groundTruth")}
              onChange={(event) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  groundTruthPath: event.target.value,
                })
              }
              {...variableDropProps({
                value: String(
                  selectedNode.config["groundTruthPath"] ?? "case.groundTruth",
                ),
                mode: "path",
                onChange: (next) =>
                  updateNodeConfig(selectedNode.id, {
                    ...selectedNode.config,
                    groundTruthPath: next,
                  }),
              })}
              placeholder="case.groundTruth"
            />
          </VariableField>
          <div className="space-y-4">
            {EVALUATOR_METRIC_GROUPS.map((group) => {
              const selected = metricsByCategory[group.id];
              return (
                <section key={group.id} className="space-y-2">
                  <p className="text-sm font-semibold text-gray-800">
                    {group.label}
                  </p>
                  <div className="grid gap-2">
                    {group.metrics.map((metric) => {
                      const checked = selected.includes(metric.id);
                      return (
                        <label
                          key={`${group.id}-${metric.id}`}
                          className={cn(
                            "flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm",
                            checked
                              ? "border-gray-900 bg-gray-50 text-gray-950"
                              : "border-gray-200 bg-white text-gray-700",
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const nextMetrics = checked
                                ? selected.filter((item) => item !== metric.id)
                                : [...selected, metric.id];
                              updateNodeConfig(
                                selectedNode.id,
                                updateMetrics(
                                  selectedNode.config,
                                  group.id,
                                  nextMetrics,
                                ),
                              );
                            }}
                            className="h-4 w-4 rounded border-gray-300"
                          />
                          <span>{metric.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-4">
        <label className="space-y-1.5">
          <span className="text-sm font-medium text-gray-700">Label</span>
          <Input
            value={selectedNode.label}
            onChange={(event) =>
              updateNode(selectedNode.id, { label: event.target.value })
            }
          />
        </label>
        <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-sm text-gray-600">
          Average score, pass rate, failed cases, and error rate.
        </div>
      </div>
    );
  }

  if (workspaceView === "list") {
    const latestRunByPipeline = new Map<string, EvalPipelineRunRecord>();
    for (const run of pipelineRuns) {
      const current = latestRunByPipeline.get(run.pipelineId);
      if (
        !current ||
        Date.parse(run.createdAt) > Date.parse(current.createdAt)
      ) {
        latestRunByPipeline.set(run.pipelineId, run);
      }
    }
    const availableTags = Array.from(
      new Set(
        Object.values(pipelineMeta).flatMap((meta) => meta.tags ?? []),
      ),
    ).sort();
    const hiddenPipelineCount = pipelineRows.filter(
      (pipeline) => pipelineMeta[pipeline.id]?.hidden,
    ).length;
    const visiblePipelines = pipelineRows.filter((pipeline) => {
      const meta = pipelineMeta[pipeline.id] ?? {};
      const query = pipelineSearch.trim().toLowerCase();
      return (
        (showHiddenPipelines || !meta.hidden) &&
        (query.length === 0 ||
          pipeline.name.toLowerCase().includes(query) ||
          pipeline.description.toLowerCase().includes(query)) &&
        (pipelineTagFilter === "all" ||
          meta.tags?.includes(pipelineTagFilter)) &&
        (pipelineStatusFilter === "all" ||
          (pipelineStatusFilter === "active"
            ? meta.active === true
            : meta.active !== true))
      );
    });

    const runBadge = (run: EvalPipelineRunRecord | undefined) => {
      if (!run) {
        return (
          <span className="rounded-md bg-gray-100 px-2 py-1 text-[11px] font-medium text-gray-500">
            Never run
          </span>
        );
      }
      const failed = run.status === "error" || (run.failed ?? 0) > 0;
      return (
        <span
          className={cn(
            "rounded-md px-2 py-1 text-[11px] font-medium",
            failed
              ? "bg-red-50 text-red-700"
              : "bg-emerald-50 text-emerald-700",
          )}
        >
          {failed ? "Failed" : "Success"}
        </span>
      );
    };

    const statusToggle = (pipeline: EvalPipeline) => {
      const active = pipelineMeta[pipeline.id]?.active === true;
      return (
        <button
          type="button"
          role="switch"
          aria-checked={active}
          aria-label={`${active ? "Deactivate" : "Activate"} ${pipeline.name}`}
          onClick={(event) => {
            event.stopPropagation();
            updatePipelineMeta(pipeline.id, { active: !active });
          }}
          className={cn(
            "relative h-5 w-9 rounded-full transition-colors",
            active ? "bg-[#1F4B4A]" : "bg-gray-300",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform",
              active ? "translate-x-[18px]" : "translate-x-0.5",
            )}
          />
        </button>
      );
    };

    const actionMenu = (pipeline: EvalPipeline) => (
      <div className="relative">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            setPipelineMenuId((current) =>
              current === pipeline.id ? null : pipeline.id,
            );
          }}
          className="flex h-8 w-8 items-center justify-center rounded-md text-gray-500 hover:bg-gray-200 hover:text-gray-900"
          aria-label={`Actions for ${pipeline.name}`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
        {pipelineMenuId === pipeline.id ? (
          <div className="absolute right-0 top-9 z-20 w-40 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
            <button
              type="button"
              onClick={() => void renamePipeline(pipeline)}
              className="w-full px-3 py-2 text-left text-[13px] text-gray-700 hover:bg-gray-100"
            >
              Rename
            </button>
            <button
              type="button"
              onClick={() => void duplicatePipeline(pipeline)}
              className="w-full px-3 py-2 text-left text-[13px] text-gray-700 hover:bg-gray-100"
            >
              Duplicate
            </button>
            <button
              type="button"
              onClick={() => void openExecutions(pipeline)}
              className="w-full px-3 py-2 text-left text-[13px] text-gray-700 hover:bg-gray-100"
            >
              View executions
            </button>
            <button
              type="button"
              onClick={() => hidePipeline(pipeline)}
              className="w-full px-3 py-2 text-left text-[13px] text-red-600 hover:bg-red-50"
            >
              Delete
            </button>
          </div>
        ) : null}
      </div>
    );

    return (
      <div className="space-y-4">
        <header className="flex h-14 items-center justify-between border-b border-gray-200">
          <h1 className="text-base font-medium text-gray-900">Pipelines</h1>
          <div className="flex items-center gap-2">
            {hiddenPipelineCount > 0 ? (
              <button
                type="button"
                onClick={() => setShowHiddenPipelines((value) => !value)}
                className="h-9 rounded-md border border-gray-300 px-3 text-[13px] text-gray-600 hover:bg-gray-50"
              >
                {showHiddenPipelines
                  ? "Hide removed"
                  : `Show hidden (${hiddenPipelineCount})`}
              </button>
            ) : null}
            <Button
              onClick={createWorkflow}
              disabled={saving}
              className="h-9 bg-[#1F4B4A] px-3 text-[13px] text-white hover:bg-[#193F3E]"
            >
              <Plus className="mr-1.5 h-4 w-4" />
              {saving ? "Creating" : "New workflow"}
            </Button>
          </div>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white p-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative block w-[200px]">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
              <Input
                value={pipelineSearch}
                onChange={(event) => setPipelineSearch(event.target.value)}
                placeholder="Search workflows"
                className="h-9 pl-9 text-[13px]"
              />
            </label>
            <label className="relative">
              <Tags className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
              <select
                value={pipelineTagFilter}
                onChange={(event) => setPipelineTagFilter(event.target.value)}
                className="h-9 appearance-none rounded-md border border-gray-300 bg-white pl-9 pr-8 text-[13px] text-gray-700"
              >
                <option value="all">All tags</option>
                {availableTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-3 h-3.5 w-3.5 text-gray-400" />
            </label>
            <div className="flex h-9 overflow-hidden rounded-md border border-gray-300 bg-white">
              {(["all", "active", "inactive"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setPipelineStatusFilter(value)}
                  className={cn(
                    "border-r border-gray-200 px-3 text-[13px] capitalize last:border-r-0",
                    pipelineStatusFilter === value
                      ? "bg-gray-200 text-gray-900"
                      : "text-gray-500 hover:bg-gray-100",
                  )}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
          <div className="flex rounded-md border border-gray-300 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setPipelineListView("list")}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded",
                pipelineListView === "list"
                  ? "bg-gray-200 text-gray-900"
                  : "text-gray-400 hover:bg-gray-100",
              )}
              aria-label="List view"
            >
              <List className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setPipelineListView("grid")}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded",
                pipelineListView === "grid"
                  ? "bg-gray-200 text-gray-900"
                  : "text-gray-400 hover:bg-gray-100",
              )}
              aria-label="Grid view"
            >
              <Grid2X2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        {workspaceBootstrapLoading && pipelineRows.length === 0 ? (
          <section className="flex min-h-[360px] items-center justify-center rounded-lg border border-gray-200 bg-white p-10 text-center">
            <LoaderCircle className="h-6 w-6 animate-spin text-gray-400" />
          </section>
        ) : visiblePipelines.length === 0 ? (
          <section className="flex min-h-[360px] flex-col items-center justify-center rounded-lg border border-gray-200 bg-white p-10 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-gray-100">
              <GitBranch className="h-6 w-6 text-gray-500" />
            </div>
            <p className="mt-4 text-[15px] font-medium text-gray-900">
              {pipelineRows.length > 0
                ? "No workflows match your filters"
                : "No workflows yet"}
            </p>
            <p className="mt-1 text-[13px] text-gray-500">
              {pipelineRows.length > 0 && hiddenPipelineCount > 0
                ? `${hiddenPipelineCount} hidden workflow${hiddenPipelineCount === 1 ? "" : "s"} in this workspace`
                : "Create your first pipeline to automate evaluations"}
            </p>
            {pipelineRows.length > 0 && hiddenPipelineCount > 0 ? (
              <Button
                variant="outline"
                onClick={() => setShowHiddenPipelines(true)}
                className="mt-4 h-9 px-3 text-[13px]"
              >
                Show hidden workflows
              </Button>
            ) : (
              <Button
                onClick={createWorkflow}
                disabled={saving}
                className="mt-4 h-9 bg-[#1F4B4A] px-3 text-[13px] text-white hover:bg-[#193F3E]"
              >
                <Plus className="mr-1.5 h-4 w-4" />
                New workflow
              </Button>
            )}
          </section>
        ) : pipelineListView === "list" ? (
          <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
            <div className="grid h-10 min-w-[920px] grid-cols-[56px_minmax(220px,1.5fr)_1fr_120px_110px_100px_48px] items-center gap-3 border-b border-gray-200 px-3 text-[11px] text-gray-400">
              <span>Status</span>
              <span>Workflow name</span>
              <span>Tags</span>
              <span>Last run status</span>
              <span>Last run time</span>
              <span>Created</span>
              <span />
            </div>
            {visiblePipelines.map((pipeline) => {
              const run = latestRunByPipeline.get(pipeline.id);
              const tags = pipelineMeta[pipeline.id]?.tags ?? [];
              return (
                <div
                  key={pipeline.id}
                  className="grid min-h-12 min-w-[920px] grid-cols-[56px_minmax(220px,1.5fr)_1fr_120px_110px_100px_48px] items-center gap-3 border-b border-gray-100 px-3 text-[13px] last:border-b-0 hover:bg-gray-50"
                >
                  {statusToggle(pipeline)}
                  <button
                    type="button"
                    onClick={() => openPipeline(pipeline)}
                    className="truncate text-left text-sm font-medium text-gray-900 hover:text-[#1F4B4A]"
                  >
                    {pipeline.name}
                  </button>
                  <div className="flex min-w-0 gap-1 overflow-hidden">
                    {tags.length > 0 ? (
                      tags.map((tag) => (
                        <span
                          key={tag}
                          className="shrink-0 rounded-md bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600"
                        >
                          {tag}
                        </span>
                      ))
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </div>
                  {runBadge(run)}
                  <span className="text-xs text-gray-500">
                    {run ? relativeTime(run.createdAt) : "—"}
                  </span>
                  <span className="text-xs text-gray-500">
                    {relativeTime(pipeline.createdAt)}
                  </span>
                  {actionMenu(pipeline)}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visiblePipelines.map((pipeline) => {
              const run = latestRunByPipeline.get(pipeline.id);
              return (
                <article
                  key={pipeline.id}
                  className="rounded-lg border border-gray-200 bg-white p-4 transition-shadow hover:shadow-[0_2px_8px_rgba(0,0,0,0.08)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => openPipeline(pipeline)}
                      className="truncate text-left text-sm font-semibold text-gray-900 hover:text-[#1F4B4A]"
                    >
                      {pipeline.name}
                    </button>
                    {actionMenu(pipeline)}
                  </div>
                  <div className="mt-4">{runBadge(run)}</div>
                  <p className="mt-2 text-xs text-gray-500">
                    {run ? relativeTime(run.createdAt) : "Never run"}
                  </p>
                  <div className="mt-5 flex justify-end">
                    {statusToggle(pipeline)}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (workspaceView === "executions") {
    const visibleRuns = createdPipeline
      ? executionRows.filter((row) => row.pipelineId === createdPipeline.id)
      : executionRows;
    const selectedRun =
      visibleRuns.find((run) => run.runId === selectedExecutionRunId) ??
      visibleRuns[0] ??
      null;
    const selectedSnapshot =
      selectedRun?.pipelineSnapshot ??
      pipelineRows.find((pipeline) => pipeline.id === selectedRun?.pipelineId);
    const executionName =
      createdPipeline?.name ??
      selectedSnapshot?.name ??
      pipelineNameById.get(selectedRun?.pipelineId ?? "") ??
      "Pipeline";
    const runDuration = (run: EvalPipelineRunRecord) => {
      const times = (run.nodeExecutions ?? [])
        .map((execution) => Date.parse(execution.recordedAt))
        .filter(Number.isFinite);
      if (times.length < 2) return "—";
      const elapsed = Math.max(...times) - Math.min(...times);
      return elapsed < 1000 ? `${elapsed} ms` : `${(elapsed / 1000).toFixed(1)} s`;
    };
    return (
      <div className="grid h-[calc(100vh-104px)] min-h-[650px] grid-rows-[56px_minmax(0,1fr)] overflow-hidden rounded-lg border border-gray-200 bg-white">
        <header className="flex items-center justify-between border-b border-gray-200 px-4">
          <div className="flex min-w-0 items-center gap-2 text-[13px]">
            <button type="button" onClick={() => setWorkspaceView("list")} className="text-gray-500 hover:text-gray-900">
              Pipelines
            </button>
            <span className="text-gray-300">›</span>
            <span className="max-w-56 truncate text-gray-700">{executionName}</span>
            <span className="text-gray-300">›</span>
            <span className="font-medium text-gray-950">Executions</span>
          </div>
          <div className="flex gap-2">
            {selectedRun ? (
              <a
                href={resultHref(selectedRun.runId, metricsBasePath)}
                className="px-2 py-1.5 text-[13px] text-[#1F4B4A] hover:text-[#193F3E]"
              >
                Open result
              </a>
            ) : null}
            {createdPipeline ? (
              <Button variant="outline" onClick={() => setWorkspaceView("editor")} className="h-8 text-[13px]">
                Return to editor
              </Button>
            ) : null}
            <button type="button" onClick={() => setWorkspaceView("list")} className="px-2 text-[13px] text-gray-500 hover:text-[#1F4B4A]">
              All pipelines
            </button>
          </div>
        </header>

        <section className="grid min-h-0 grid-cols-[280px_minmax(0,1fr)] overflow-hidden">
          <aside className="grid min-h-0 grid-rows-[44px_minmax(0,1fr)] border-r border-gray-200 bg-white">
            <div className="flex items-center gap-2 border-b border-gray-200 px-4">
              <p className="text-[13px] font-medium text-gray-950">Executions</p>
              <span className="rounded-md bg-gray-100 px-2 py-0.5 text-[11px] text-gray-500">
                {visibleRuns.length} runs
              </span>
            </div>
            {loadingExecutions ? (
              <div className="h-16" aria-busy="true" />
            ) : visibleRuns.length === 0 ? (
              <p className="p-4 text-sm text-gray-500">No executions saved yet.</p>
            ) : (
              <div className="min-h-0 overflow-auto">
                {visibleRuns.map((run) => {
                  const snapshot =
                    run.pipelineSnapshot ??
                    pipelineRows.find((pipeline) => pipeline.id === run.pipelineId);
                  const failed = run.status === "error" || (run.failed ?? 0) > 0;
                  const selected = selectedRun?.runId === run.runId;
                  return (
                    <button
                      key={`${run.pipelineId}-${run.runId}`}
                      type="button"
                      onClick={() => setSelectedExecutionRunId(run.runId)}
                      className={cn(
                        "grid h-14 w-full grid-cols-[10px_minmax(0,1fr)_auto] items-center gap-2 border-b border-gray-100 px-3 text-left transition hover:bg-gray-50",
                        selected && "border-l-2 border-l-[#1F4B4A] bg-gray-50 pl-[10px]",
                      )}
                    >
                      <span className={cn("h-2 w-2 rounded-full", failed ? "bg-[#E24B4A]" : "bg-[#1D9E75]")} />
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-gray-900">
                          {snapshot?.name ??
                            pipelineNameById.get(run.pipelineId) ??
                            run.pipelineId}
                        </p>
                        <div className="mt-0.5 flex items-center gap-2">
                          <span className="text-xs text-gray-500">{relativeTime(run.createdAt)}</span>
                          <span className="font-mono text-[11px] text-gray-400" title={run.runId}>
                            {run.runId.slice(0, 8)}
                          </span>
                        </div>
                      </div>
                      <span className="text-xs text-gray-500">{runDuration(run)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          <main className="min-h-0 min-w-0 bg-white">
            {selectedRun ? (
              <div className="h-full">
                {loadingExecutionDetail ? (
                  <div
                    className="flex h-full items-center justify-center text-sm text-gray-500"
                    aria-busy="true"
                  >
                    Loading execution details...
                  </div>
                ) : selectedSnapshot ? (
                  <ReadOnlyPipelineCanvas
                    pipeline={selectedSnapshot}
                    nodeExecutions={selectedRun.nodeExecutions}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-gray-500">
                    Pipeline snapshot unavailable.
                  </div>
                )}
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-gray-500">
                Select an execution to preview its pipeline.
              </div>
            )}
          </main>
        </section>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] grid h-screen min-h-0 grid-rows-[56px_minmax(0,1fr)] overflow-hidden bg-[#F7F7F8] text-gray-950">
      <header className="relative z-40 flex items-center justify-between border-b border-gray-200 bg-white px-3">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setWorkspaceView("list")}
            className="flex h-8 w-8 items-center justify-center rounded-md text-gray-500 hover:bg-gray-200 hover:text-gray-900"
            aria-label="Back to pipelines"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceView("list")}
            className="text-[13px] text-gray-500 hover:text-gray-900"
          >
            Pipelines
          </button>
          <span className="text-gray-300">›</span>
          <input
            value={pipelineName}
            onChange={(event) => setPipelineName(event.target.value)}
            onBlur={() => {
              if (createdPipeline && pipelineName.trim()) {
                void updateEvalPipeline(createdPipeline.id, {
                  name: pipelineName.trim(),
                }).then((updated) => {
                  setCreatedPipeline(updated);
                  setPipelineRows((current) =>
                    current.map((item) =>
                      item.id === updated.id ? updated : item,
                    ),
                  );
                });
              }
            }}
            className="min-w-0 max-w-[260px] truncate rounded px-1 py-1 text-[13px] font-medium text-gray-900 outline-none hover:bg-gray-100 focus:bg-white focus:ring-1 focus:ring-[#1F4B4A]/40"
            aria-label="Workflow name"
          />
        </div>

        <div className="absolute left-1/2 top-0 flex h-full -translate-x-1/2 items-end gap-1">
          <button
            type="button"
            className="h-full border-b-2 border-[#1F4B4A] px-4 text-[13px] font-medium text-gray-900"
          >
            Editor
          </button>
          <button
            type="button"
            onClick={() => openExecutions(createdPipeline ?? undefined)}
            className="h-full border-b-2 border-transparent px-4 text-[13px] font-medium text-gray-500 hover:text-gray-900"
          >
            Executions
          </button>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={savePipeline}
            disabled={saving}
            className="h-8 px-3 text-[13px]"
          >
            <Save className="mr-1.5 h-3.5 w-3.5" />
            {saving ? "Saving" : "Save"}
          </Button>
          {running ? (
            <Button
              type="button"
              onClick={stopPipelineRun}
              className="h-8 bg-red-600 px-3 text-[13px] text-white hover:bg-red-700"
            >
              <Square className="mr-1.5 h-3.5 w-3.5 fill-current" />
              Abort
            </Button>
          ) : (
            <Button
              onClick={saveAndRunPipeline}
              disabled={saving}
              className="h-8 bg-[#1F4B4A] px-3 text-[13px] text-white hover:bg-[#193F3E]"
            >
              <Play className="mr-1.5 h-3.5 w-3.5" />
              Execute
            </Button>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => setEditorMenuOpen((value) => !value)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-gray-500 hover:bg-gray-200 hover:text-gray-900"
              aria-label="More workflow actions"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {editorMenuOpen ? (
              <div className="absolute right-0 top-9 z-50 w-40 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                <button
                  type="button"
                  onClick={() => {
                    setExecutionLogs([]);
                    setEditorMenuOpen(false);
                  }}
                  className="w-full px-3 py-2 text-left text-[13px] text-gray-700 hover:bg-gray-100"
                >
                  Clear execution
                </button>
                {running ? (
                  <button
                    type="button"
                    onClick={() => {
                      stopPipelineRun();
                      setEditorMenuOpen(false);
                    }}
                    className="w-full px-3 py-2 text-left text-[13px] text-red-600 hover:bg-red-50"
                  >
                    Abort execution
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div
        className={cn(
          "grid min-h-0 flex-1",
          executionPanelOpen
            ? "grid-cols-[minmax(0,1fr)]"
            : selectedNode
              ? selectedNode.type === "agent" || selectedNode.type === "connector"
                ? "grid-cols-[248px_minmax(0,1fr)_420px]"
                : "grid-cols-[248px_minmax(0,1fr)_360px]"
              : "grid-cols-[248px_minmax(0,1fr)]",
        )}
      >
        {!executionPanelOpen ? (
        <aside className="flex min-h-0 flex-col border-r border-gray-200 bg-white">
          <div className="border-b border-gray-200 px-4 py-3">
            <p className="text-[13px] font-semibold text-gray-900">Components</p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {PALETTE.map((item) => {
              const visual = nodeVisual(item.type);
              const Icon = item.icon;
              return (
                <PipelineComponentPaletteItem
                  key={item.type}
                  label={item.label}
                  accent={visual.accent}
                  iconBackground={visual.iconBackground}
                  Icon={Icon}
                  onDragStart={(event) => onPaletteDragStart(event, item.type)}
                  onClick={() => {
                    addNode(item.type, 460 + nodes.length * 28, 170 + nodes.length * 74);
                  }}
                />
              );
            })}
          </div>
        </aside>
        ) : null}

        <div className="relative min-h-0 flex flex-col">
        <section className="relative min-h-0 flex-1 overflow-hidden">
          <div className="hidden flex-wrap items-center gap-3 border-b border-gray-200 px-4 py-3">
            <Input
              value={pipelineName}
              onChange={(event) => {
                setPipelineName(event.target.value);
              }}
              className="max-w-[280px]"
            />
            <Input
              value={projectId}
              onChange={(event) => {
                setProjectId(event.target.value);
              }}
              className="max-w-[180px]"
            />
            {connectionDraft ? (
              <Badge className="bg-amber-100 text-amber-800">
                Drag to an input port to connect
              </Badge>
            ) : null}
          </div>
          <div
            ref={canvasRef}
            onDragOver={(event) => event.preventDefault()}
            onDrop={onCanvasDrop}
            onMouseDown={startCanvasPan}
            onMouseMove={moveCanvasPan}
            onMouseUp={stopCanvasPan}
            onMouseLeave={stopCanvasPan}
            className={cn(
              "relative h-full overflow-auto bg-[#F7F7F8] bg-[radial-gradient(circle_at_1px_1px,#D1D5DB_1.5px,transparent_0)] bg-[size:20px_20px]",
              connectionDraft ? "cursor-crosshair" : "cursor-grab",
            )}
          >
            <div className="absolute bottom-12 left-4 z-40 flex items-center overflow-hidden rounded-md border border-gray-300 bg-gray-100">
              <button
                type="button"
                onClick={() =>
                  setCanvasZoom((current) => Math.max(0.5, current - 0.1))
                }
                className="inline-flex h-8 w-8 items-center justify-center text-gray-600 hover:bg-gray-200 hover:text-gray-950"
                title="Zoom out"
              >
                <span className="text-lg leading-none">−</span>
              </button>
              <button
                type="button"
                onClick={() => setCanvasZoom(1)}
                className="inline-flex h-8 min-w-9 items-center justify-center border-x border-gray-300 px-2 text-[11px] font-medium text-gray-600 hover:bg-gray-200 hover:text-gray-950"
                title="Fit canvas"
              >
                Fit
              </button>
              <button
                type="button"
                onClick={() =>
                  setCanvasZoom((current) => Math.min(1.8, current + 0.1))
                }
                className="inline-flex h-8 w-8 items-center justify-center text-gray-600 hover:bg-gray-200 hover:text-gray-950"
                title="Zoom in"
              >
                <span className="text-lg leading-none">+</span>
              </button>
            </div>
            <div
              className="relative min-h-[2400px] min-w-[3600px] origin-top-left"
              style={{
                transform: `scale(${canvasZoom})`,
                width: `${100 / canvasZoom}%`,
                height: `${100 / canvasZoom}%`,
              }}
            >
            {nodes.length === 0 ? (
              <div className="absolute left-1/2 top-1/2 w-[340px] -translate-x-1/2 -translate-y-1/2 rounded-md border border-dashed border-gray-300 bg-white/95 p-6 text-center shadow-xl">
                <GitBranch className="mx-auto h-8 w-8 text-gray-600" />
                <p className="mt-3 text-sm font-medium text-gray-950">
                  Blank pipeline
                </p>
                <p className="mt-1 text-sm text-gray-500">
                  Drag nodes here, then connect and configure them.
                </p>
              </div>
            ) : null}

            <svg className="absolute inset-0 h-full w-full">
              {connectionDraft ? (
                <path
                  d={connectionBezierPath(
                    connectionDraft.x1,
                    connectionDraft.y1,
                    connectionDraft.x2,
                    connectionDraft.y2,
                  )}
                  fill="none"
                  stroke="#378ADD"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray="6 4"
                  className="pointer-events-none"
                />
              ) : null}
              {edges.map((edge, edgeIndex) => {
                const from = nodes.find((node) => node.id === edge.from);
                const to = nodes.find((node) => node.id === edge.to);
                if (!from || !to) return null;
                const fromPort = edge.fromPort ?? "default";
                const toPort = edge.toPort ?? "default";
                const x1 = from.x + WORKFLOW_NODE_WIDTH;
                const y1 = getOutputPortY(from.y, from.type, fromPort, from.config);
                const x2 = to.x;
                const y2 = getInputPortY(to.y, to.type, toPort, to.config);
                const edgeHasError =
                  failedWorkflowNodeIds.has(edge.from) ||
                  failedWorkflowNodeIds.has(edge.to);
                const returnsToLoop = to.type === "loop" && x2 < x1;
                const lane = 34 + (edgeIndex % 5) * 18;
                const path = returnsToLoop
                  ? `M ${x1} ${y1} C ${x1 + lane} ${y1}, ${x1 + lane} ${Math.max(from.y, to.y) + 116 + lane}, ${x1 + lane} ${Math.max(from.y, to.y) + 116 + lane} L ${x2 - lane} ${Math.max(from.y, to.y) + 116 + lane} C ${x2 - lane} ${Math.max(from.y, to.y) + 116 + lane}, ${x2 - lane} ${y2}, ${x2} ${y2}`
                  : x2 < x1
                    ? `M ${x1} ${y1} C ${x1 + lane} ${y1}, ${x1 + lane} ${Math.max(from.y, to.y) + 96 + lane}, ${x1 + lane} ${Math.max(from.y, to.y) + 96 + lane} L ${x2 - lane} ${Math.max(from.y, to.y) + 96 + lane} C ${x2 - lane} ${Math.max(from.y, to.y) + 96 + lane}, ${x2 - lane} ${y2}, ${x2} ${y2}`
                    : connectionBezierPath(x1, y1, x2, y2);
                return (
                  <g key={edge.id}>
                    <path
                      d={path}
                      fill="none"
                      stroke="transparent"
                      strokeWidth="12"
                      onMouseEnter={() => setHoveredEdgeId(edge.id ?? null)}
                      onMouseLeave={() => setHoveredEdgeId(null)}
                    />
                    <path
                      d={path}
                      fill="none"
                      stroke={
                        hoveredEdgeId === edge.id
                          ? "#378ADD"
                          : edgeHasError
                            ? "#DC2626"
                            : "#94A3B8"
                      }
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      strokeWidth="1.5"
                      className="pointer-events-none"
                    />
                  </g>
                );
              })}
            </svg>

            {edges.map((edge, edgeIndex) => {
              const from = nodes.find((node) => node.id === edge.from);
              const to = nodes.find((node) => node.id === edge.to);
              if (!from || !to) return null;
              const fromPort = edge.fromPort ?? "default";
              const toPort = edge.toPort ?? "default";
              const y1 = getOutputPortY(from.y, from.type, fromPort, from.config);
              const x1 = from.x + WORKFLOW_NODE_WIDTH;
              const x2 = to.x;
              const y2 = getInputPortY(to.y, to.type, toPort, to.config);
              const lane = 34 + (edgeIndex % 5) * 18;
              const returnsToLoop = to.type === "loop" && x2 < x1;
              const x = x2 < x1
                ? (x1 + lane + x2 - lane) / 2
                : (x1 + x2) / 2;
              const y = x2 < x1
                ? Math.max(from.y, to.y) + (returnsToLoop ? 116 : 96) + lane
                : (y1 + y2) / 2;
              const sourceState = workflowNodeStates[edge.from];
              const sourceOutput =
                sourceState?.outputs?.[edge.fromPort ?? "default"] ??
                sourceState?.output ??
                nodeTestStates[edge.from]?.output;
              const label = itemCountLabel(sourceOutput);
              return (
                <div
                  key={`edge-ui-${edge.id}`}
                  className="group absolute z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2"
                  onMouseEnter={() => setHoveredEdgeId(edge.id ?? null)}
                  onMouseLeave={() => setHoveredEdgeId(null)}
                  style={{ left: x, top: y }}
                >
                  {label ? (
                    <span className="rounded bg-white/90 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 shadow-sm">
                      {label}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      removeEdge(edge.id);
                    }}
                     className={cn(
                       "inline-flex h-5 w-5 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600",
                       hoveredEdgeId === edge.id
                         ? "opacity-100"
                         : "pointer-events-none opacity-0",
                     )}
                    title="Delete connection"
                  >
                     <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}

            {nodes.map((node) => {
              const Icon = nodeIcon(node.type);
              const visual = nodeVisual(node.type);
              const selected = selectedNodeId === node.id;
              const testState = nodeTestStates[node.id];
              const workflowState = workflowNodeStates[node.id];
              const displayStatus:
                | WorkflowNodeState["status"]
                | NodeTestState["status"]
                | undefined = workflowState?.status ?? testState?.status;

              return (
                <PipelineWorkflowNode
                  key={node.id}
                  id={node.id}
                  label={node.label}
                  type={node.type}
                  config={node.config}
                  x={node.x}
                  y={node.y}
                  selected={selected}
                  accent={visual.accent}
                  iconBackground={visual.iconBackground}
                  Icon={Icon}
                  displayStatus={displayStatus}
                  connectionActive={Boolean(connectionDraft)}
                  activeOutputPortId={
                    connectionDraft?.fromNodeId === node.id
                      ? connectionDraft.fromPort
                      : null
                  }
                  hoveredInputPortId={
                    hoveredInputPort?.nodeId === node.id
                      ? hoveredInputPort.portId
                      : null
                  }
                  onSelect={() => setSelectedNodeId(node.id)}
                  onDelete={() => deleteNode(node.id)}
                  onDragExistingStart={(event) => {
                    event.dataTransfer.setData(
                      "application/qwery-existing-node",
                      node.id,
                    );
                  }}
                  onConnectOutputPointerDown={(event, portId) => {
                    beginConnection(node.id, portId, event);
                  }}
                  onConnectInputPointerEnter={(portId) => {
                    if (!connectionDraft || connectionDraft.fromNodeId === node.id) {
                      return;
                    }
                    setHoveredInputPort({ nodeId: node.id, portId });
                  }}
                  onConnectInputPointerLeave={(portId) => {
                    setHoveredInputPort((current) =>
                      current?.nodeId === node.id && current.portId === portId
                        ? null
                        : current,
                    );
                  }}
                  onNodeDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                />
              );
            })}
            </div>
          </div>
        </section>

        <section
          className={cn(
            "shrink-0 border-t border-gray-200 bg-white transition-all",
            logsOpen ? "h-[200px]" : "h-9",
          )}
        >
          <button
            type="button"
            onClick={() => setLogsOpen((value) => !value)}
            className="flex h-9 w-full items-center justify-between px-4 text-left hover:bg-gray-100"
          >
            <div className="flex items-center gap-3">
              <p className="text-[13px] font-medium text-gray-900">Logs</p>
              {running ? (
                <Badge className="bg-accent-soft text-[#1F4B4A]">
                  running
                </Badge>
              ) : status ? (
                <Badge className="bg-emerald-100 text-emerald-700">
                  {status}
                </Badge>
              ) : null}
            </div>
            {logsOpen ? (
              <ChevronDown className="h-4 w-4 text-gray-400" />
            ) : (
              <ChevronUp className="h-4 w-4 text-gray-400" />
            )}
          </button>
          {logsOpen ? (
            <div className="h-[164px] overflow-auto border-t border-gray-200 px-4 py-3">
              {executionLogs.length === 0 ? (
                <div className="flex h-full items-center justify-center text-center">
                  <p className="text-xs text-gray-500">
                    Run the workflow to see logs here
                  </p>
                </div>
              ) : (
                <div className="space-y-1 font-mono text-xs">
                  {[...executionLogs].reverse().map((log) => (
                    <div
                      key={log.id}
                      className={cn(
                        "rounded px-2 py-1.5",
                        log.level === "success" &&
                          "bg-emerald-50 text-emerald-900",
                        log.level === "error" &&
                          "bg-red-50 text-red-900",
                        log.level === "info" &&
                          "bg-gray-50 text-gray-800",
                      )}
                    >
                      <span className="mr-3 text-gray-400">{log.at}</span>
                      <span>{log.message}</span>
                    </div>
                  ))}
                </div>
              )}
              {error ? (
                <div className="mx-auto mt-3 max-w-5xl rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                  {error}
                </div>
              ) : null}
              {runResult ? (
                <div className="mx-auto mt-3 max-w-5xl rounded-md border border-gray-200 bg-gray-50 p-3 text-sm text-gray-800">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span>
                      Total {runResult.execution.total} · Passed{" "}
                      {runResult.execution.passed} · Failed{" "}
                      {runResult.execution.failed} · Avg{" "}
                      {runResult.execution.avgScore}
                    </span>
                    <a
                      href={resultHref(runResult.run.id, metricsBasePath)}
                      className="font-medium text-gray-950 hover:text-gray-700"
                    >
                      Open result
                    </a>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>

        {executionPanelOpen && selectedNode ? (
          <PipelineNodeExecutionOverlay
            onClose={closeExecutionPanel}
            inputPanel={
              <PipelineExecutionInputPanel
                fields={selectedNodeExecutionFields}
                running={testingNodeId === selectedNode.id}
                onChange={(fieldId, value) =>
                  updateExecutionInputDraft(selectedNode.id, fieldId, value)
                }
                onExecute={() => void testSelectedNode()}
                onAbort={stopNodeTest}
                loopBodyMode={isLoopBodyNode}
                loopRuns={
                  isLoopBodyNode && selectedLoopRuns.length > 0
                    ? selectedLoopRunsForNode
                    : undefined
                }
                selectedRunIndex={
                  isLoopBodyNode ? selectedLoopRunIndex : null
                }
                onSelectedRunIndexChange={
                  isLoopBodyNode ? setSelectedLoopRunIndex : undefined
                }
              />
            }
            configHeader={renderExecutionConfigHeader()}
            configBody={<div className="p-4">{renderNodeConfig()}</div>}
            outputPanel={
              <PipelineExecutionOutputPanel
                running={testingNodeId === selectedNode.id}
                status={
                  isLoopBodyNode && selectedLoopRunIndex !== null
                    ? (selectedLoopRunsForNode
                        .find((run) => run.index === selectedLoopRunIndex)
                        ?.nodes.find((node) => node.nodeId === selectedNode.id)
                        ?.status ??
                      workflowIterationStates[selectedNode.id]?.find(
                        (row) => row.iteration.index === selectedLoopRunIndex,
                      )?.status ??
                      nodeTestStates[selectedNode.id]?.status)
                    : (workflowNodeStates[selectedNode.id]?.status ??
                      nodeTestStates[selectedNode.id]?.status)
                }
                latencyMs={nodeTestStates[selectedNode.id]?.latencyMs}
                error={
                  isLoopBodyNode && selectedLoopRunIndex !== null
                    ? (selectedLoopRunsForNode
                        .find((run) => run.index === selectedLoopRunIndex)
                        ?.nodes.find((node) => node.nodeId === selectedNode.id)
                        ?.error ??
                      workflowIterationStates[selectedNode.id]?.find(
                        (row) => row.iteration.index === selectedLoopRunIndex,
                      )?.error ??
                      nodeTestStates[selectedNode.id]?.error)
                    : (workflowNodeStates[selectedNode.id]?.error ??
                      nodeTestStates[selectedNode.id]?.error)
                }
                output={
                  selectedNode.type === "loop"
                    ? (workflowNodeStates[selectedNode.id]?.output ??
                      nodeTestStates[selectedNode.id]?.output)
                    : isLoopBodyNode && selectedLoopRunIndex !== null
                      ? (selectedLoopRunsForNode
                          .find((run) => run.index === selectedLoopRunIndex)
                          ?.nodes.find(
                            (node) => node.nodeId === selectedNode.id,
                          )?.output ??
                        workflowIterationStates[selectedNode.id]?.find(
                          (row) => row.iteration.index === selectedLoopRunIndex,
                        )?.output ??
                        workflowNodeStates[selectedNode.id]?.output ??
                        nodeTestStates[selectedNode.id]?.output)
                      : (workflowNodeStates[selectedNode.id]?.output ??
                        nodeTestStates[selectedNode.id]?.output)
                }
                outputFields={selectedNodeOutputFields}
                loopRuns={
                  selectedEnclosingLoopId && selectedLoopRuns.length > 0
                    ? selectedLoopRunsForNode
                    : undefined
                }
                loopRunMode={
                  selectedNode.type === "loop" ? "loop-item" : "body-node"
                }
                bodyNodeId={
                  selectedNode.type === "loop" ? undefined : selectedNode.id
                }
                selectedRunIndex={selectedLoopRunIndex}
                onSelectedRunIndexChange={setSelectedLoopRunIndex}
              />
            }
          />
        ) : null}
        </div>

        {selectedNode && !executionPanelOpen ? (
          <aside className="flex min-h-0 flex-col border-l border-gray-200 bg-white shadow-[-8px_0_24px_rgba(15,23,42,0.04)]">
            {renderSelectedNodeConfigHeader()}
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {renderNodeConfig()}
              <div className="mt-4 border-t border-gray-200 pt-4">
                <Button
                  variant="outline"
                  onClick={testSelectedNode}
                  disabled={testingNodeId !== null || running}
                  className="w-full"
                >
                  <Play className="mr-2 h-4 w-4" />
                  {testingNodeId === selectedNode.id ? "Testing" : "Test This Node"}
                </Button>
                {testingNodeId === selectedNode.id ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={stopNodeTest}
                    className="mt-2 w-full border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700"
                  >
                    <Square className="mr-2 h-4 w-4 fill-current" />
                    Abort
                  </Button>
                ) : null}
                {nodeTestStates[selectedNode.id] ? (
                  <div
                    className={cn(
                      "mt-3 rounded-md border p-3 text-xs leading-5",
                      nodeTestStates[selectedNode.id]?.status === "success"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                        : "border-red-200 bg-red-50 text-red-900",
                    )}
                  >
                    <p className="font-semibold">
                      {nodeTestStates[selectedNode.id]?.status}
                      {nodeTestStates[selectedNode.id]?.latencyMs
                        ? ` in ${nodeTestStates[selectedNode.id]?.latencyMs}ms`
                        : ""}
                    </p>
                    {nodeTestStates[selectedNode.id]?.error ? (
                      <pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-words">
                        {nodeTestStates[selectedNode.id]?.error}
                      </pre>
                    ) : null}
                    {nodeTestStates[selectedNode.id]?.output !== undefined ? (
                      <div className="mt-2 h-72 overflow-hidden rounded border border-gray-200 bg-white text-gray-900">
                        <DataViewer value={nodeTestStates[selectedNode.id]?.output} />
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </aside>
        ) : null}
      </div>
    </div>

  );
}
