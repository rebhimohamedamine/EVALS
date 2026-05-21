"use client";

import { useMemo, useRef, useState } from "react";
import type { ComponentType, DragEvent } from "react";
import {
  BarChart3,
  BrainCircuit,
  CheckCircle2,
  Database,
  GitBranch,
  Play,
  PlugZap,
  Save,
  Trash2,
  Code2,
  Square,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createEvalPipeline,
  importEvalBenchmark,
  runEvalPipeline,
  testEvalPipeline,
} from "@/lib/api/evaluation";
import type { EvalBenchmarkDefinition } from "@/lib/api/evaluation";
import { cn } from "@/lib/utils";
import type { EvalDataset } from "@/types/evaluation";
import type {
  EvalConnector,
  EvalPipeline,
  EvalPipelineEdge,
  EvalPipelineNodeType,
  RunEvalPipelineResult,
  TestEvalPipelineResult,
} from "@/types/nocode-pipeline";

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

type PipelineBuilderProps = {
  connectors: EvalConnector[];
  datasets: EvalDataset[];
  benchmarkDatasets: EvalDataset[];
  benchmarks: EvalBenchmarkDefinition[];
  pipelines: EvalPipeline[];
};

type PaletteItem = {
  type: EvalPipelineNodeType;
  label: string;
  icon: ComponentType<{ className?: string }>;
};

const PALETTE: PaletteItem[] = [
  { type: "dataset", label: "Dataset", icon: Database },
  { type: "benchmark", label: "Benchmark", icon: Database },
  { type: "code", label: "Code", icon: Code2 },
  { type: "connector", label: "AI Connector", icon: PlugZap },
  { type: "evaluator", label: "Evaluator", icon: BrainCircuit },
  { type: "aggregator", label: "Aggregator", icon: BarChart3 },
];

const OVERALL_METRICS = [
  { id: "exact_match", label: "Exact match" },
  { id: "string_similarity", label: "String similarity" },
  { id: "contains_match", label: "Contains" },
  { id: "task_completion", label: "Task completion" },
  { id: "tool_correctness", label: "Tool correctness" },
  { id: "step_efficiency", label: "Step efficiency" },
];

const DEFAULT_BIRD_PAYLOAD = JSON.stringify(
  {
    question: "{{benchmark.question}}",
    datasources: "{{code.datasources}}",
    model: "ollama-cloud/gemma4:31b-cloud",
    metadata: {
      webSearch: false,
      agentVersion: "bird-pipeline",
      benchmarkId: "{{benchmark.id}}",
      benchmarkSplit: "{{benchmark.split}}",
      birdDbId: "{{benchmark.databaseId}}",
      birdDifficulty: "{{benchmark.difficulty}}",
      evidence: "{{benchmark.evidence}}",
      goldenSql: "{{benchmark.goldenSql}}",
    },
  },
  null,
  2,
);

const DEFAULT_CODE_NODE_SCRIPT = `const sqlitePath = context.benchmark?.sqlitePath;
const databaseId = context.benchmark?.databaseId ?? "bird";
const outDir = helpers.path.join(helpers.outputDir, "bird-duckdb");
await helpers.fs.mkdir(outDir, { recursive: true });

const duckdbPath = helpers.path.join(outDir, String(databaseId) + ".duckdb");

const duckdb = await helpers.buildDuckDbFromSQLite(
  sqlitePath,
  String(databaseId),
  duckdbPath
);

return {
  sqlitePath,
  duckdbPath: duckdb.duckdbPath,
  tableCount: duckdb.tableCount,
  rowCount: duckdb.rowCount,
  relationshipCount: duckdb.relationshipCount,
  tables: duckdb.tables,
  datasources: [
    {
      name: "BIRD " + databaseId,
      provider: "duckdb",
      driver: "duckdb",
      kind: "embedded",
      config: {
        database: duckdb.duckdbPath
      }
    }
  ]
};`;

function nodeIcon(type: EvalPipelineNodeType) {
  return PALETTE.find((item) => item.type === type)?.icon ?? GitBranch;
}

function nextLabel(type: EvalPipelineNodeType) {
  if (type === "dataset") return "Dataset";
  if (type === "benchmark") return "BIRD benchmark";
  if (type === "code") return "Code transform";
  if (type === "connector") return "AI connector";
  if (type === "evaluator") return "Evaluator";
  return "Aggregator";
}

function defaultConfig(type: EvalPipelineNodeType): Record<string, unknown> {
  if (type === "evaluator") {
    return {
      agentVersion: "visual-pipeline-v1",
      metrics: {
        overall: ["exact_match", "string_similarity"],
      },
    };
  }
  if (type === "aggregator") {
    return {
      metrics: ["average_score", "pass_rate", "error_rate"],
    };
  }
  if (type === "code") {
    return {
      mode: "custom_javascript",
      namePrefix: "BIRD",
      code: DEFAULT_CODE_NODE_SCRIPT,
    };
  }
  return {};
}

function connectorLabel(connector?: EvalConnector) {
  if (!connector) return "Select connector";
  return `${connector.config.method} ${connector.config.url}`;
}

function asMetrics(config: Record<string, unknown>) {
  const metrics = config["metrics"];
  if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) {
    return [];
  }
  const overall = (metrics as Record<string, unknown>)["overall"];
  return Array.isArray(overall)
    ? overall.filter((metric): metric is string => typeof metric === "string")
    : [];
}

function updateMetrics(config: Record<string, unknown>, metrics: string[]) {
  return {
    ...config,
    metrics: {
      ...(typeof config["metrics"] === "object" &&
      config["metrics"] !== null &&
      !Array.isArray(config["metrics"])
        ? (config["metrics"] as Record<string, unknown>)
        : {}),
      overall: metrics,
    },
  };
}

function resultHref(runId: string) {
  return `/dashboard/metrics/${encodeURIComponent(runId)}`;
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

function previewJson(value: unknown) {
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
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
      ? !datasourceRoot.includes("\\qwery-eval\\") &&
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

export function PipelineBuilder({
  connectors,
  datasets,
  benchmarkDatasets,
  benchmarks,
  pipelines,
}: PipelineBuilderProps) {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const datasetOptions = useMemo<DatasetOption[]>(
    () => [
      ...datasets.map((dataset) => datasetOption(dataset, "dataset")),
      ...benchmarkDatasets.map((dataset) => datasetOption(dataset, "benchmark")),
      ...backendBenchmarkOptions(benchmarks),
    ],
    [benchmarkDatasets, benchmarks, datasets],
  );

  const [pipelineName, setPipelineName] = useState("Untitled pipeline");
  const [projectId, setProjectId] = useState("qwery-core");
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [edges, setEdges] = useState<EvalPipelineEdge[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectingFromId, setConnectingFromId] = useState<string | null>(null);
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
    Record<string, NodeTestState>
  >({});

  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? null;

  function selectedBenchmarkDefinition(node: CanvasNode) {
    const benchmarkId = node.config["benchmarkId"];
    return typeof benchmarkId === "string"
      ? benchmarks.find((benchmark) => benchmark.id === benchmarkId)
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
    const imported = await importEvalBenchmark(benchmark.id, {
      projectId: projectId.trim() || "qwery-core",
      datasetName,
      appendBenchmarkFile: true,
      ...filters.requestBody,
    });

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
            },
          }
        : node,
    );
    setNodes(nextNodes);
    setCreatedPipeline(null);
    return { nodes: nextNodes, datasetId: imported.dataset.id };
  }

  function addNode(type: EvalPipelineNodeType, x: number, y: number) {
    const id = `${type}-${Date.now()}`;
    const node: CanvasNode = {
      id,
      type,
      label: nextLabel(type),
      x,
      y,
      config: defaultConfig(type),
    };
    setNodes((current) => [...current, node]);
    setSelectedNodeId(id);
    setCreatedPipeline(null);
    setRunResult(null);
    setNodeTestStates({});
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
    const x = Math.max(16, event.clientX - (rect?.left ?? 0) - 96);
    const y = Math.max(16, event.clientY - (rect?.top ?? 0) - 32);

    if (existingNodeId) {
      updateNode(existingNodeId, { x, y });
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
    setCreatedPipeline(null);
    setRunResult(null);
    setNodeTestStates({});
  }

  function updateNodeConfig(nodeId: string, config: Record<string, unknown>) {
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId ? { ...node, config } : node,
      ),
    );
    setCreatedPipeline(null);
    setRunResult(null);
    setNodeTestStates({});
  }

  function deleteNode(nodeId: string) {
    setNodes((current) => current.filter((node) => node.id !== nodeId));
    setEdges((current) =>
      current.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
    );
    setSelectedNodeId((current) => (current === nodeId ? null : current));
    setConnectingFromId((current) => (current === nodeId ? null : current));
    setCreatedPipeline(null);
    setRunResult(null);
  }

  function startConnection(nodeId: string) {
    setConnectingFromId((current) => (current === nodeId ? null : nodeId));
  }

  function finishConnection(nodeId: string) {
    if (!connectingFromId || connectingFromId === nodeId) {
      setConnectingFromId(null);
      return;
    }
    const id = `${connectingFromId}-${nodeId}`;
    setEdges((current) =>
      current.some((edge) => edge.from === connectingFromId && edge.to === nodeId)
        ? current
        : [...current, { id, from: connectingFromId, to: nodeId }],
    );
    setConnectingFromId(null);
    setCreatedPipeline(null);
    setRunResult(null);
  }

  function removeEdge(edgeId: string | undefined) {
    setEdges((current) => current.filter((edge) => edge.id !== edgeId));
    setCreatedPipeline(null);
    setRunResult(null);
  }

  function validateGraph(nodeList = nodes) {
    const datasetNode =
      nodeList.find((node) => node.type === "dataset") ??
      nodeList.find((node) => node.type === "benchmark");
    const connectorNode = nodeList.find((node) => node.type === "connector");
    const codeNode = nodeList.find((node) => node.type === "code");
    const evaluatorNode = nodeList.find((node) => node.type === "evaluator");
    const aggregatorNode = nodeList.find((node) => node.type === "aggregator");

    if (!datasetNode) throw new Error("Drop a dataset or benchmark node.");
    if (!connectorNode) throw new Error("Drop an AI connector node.");
    if (!evaluatorNode) throw new Error("Drop an evaluator node.");
    if (!aggregatorNode) throw new Error("Drop an aggregator node.");
    const hasDatasetId =
      typeof datasetNode.config["datasetId"] === "string" &&
      datasetNode.config["datasetId"].length > 0;
    const hasBackendBenchmark =
      datasetNode.type === "benchmark" &&
      typeof datasetNode.config["benchmarkId"] === "string";
    if (!hasDatasetId && !hasBackendBenchmark) {
      throw new Error("Configure the dataset or benchmark node.");
    }
    if (typeof connectorNode.config["connectorId"] !== "string") {
      throw new Error("Configure the connector node.");
    }
    if (!codeNode) {
      throw new Error("Drop a Code node to transform benchmark data.");
    }
    if (asMetrics(evaluatorNode.config).length === 0) {
      throw new Error("Configure at least one evaluator metric.");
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
      if (node.type !== "connector") {
        return {
          id: node.id,
          type: node.type,
          label: node.label,
          config: node.config,
        };
      }

      const connector = connectors.find(
        (item) => item.id === node.config["connectorId"],
      );
      const payloadTemplate = parseJson(
        payloadTextFromNode(node, connector),
        "Connector payload template",
      );
      const { payloadTemplateText: _payloadTemplateText, ...config } =
        node.config;

      return {
        id: node.id,
        type: node.type,
        label: node.label,
        config: {
          ...config,
          payloadTemplate,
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
        "No-code visual pipeline created from the qwery-eval canvas.",
      nodes: buildApiNodes(nodeList),
      edges,
      graph,
    };
  }

  async function savePipeline() {
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const { graph: _graph, ...input } = buildPipelineInput();
      const pipeline = await createEvalPipeline(input);
      setCreatedPipeline(pipeline);
      setStatus("Pipeline created.");
      return pipeline;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create pipeline.");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function prepareNodesForRun() {
    const graph = validateGraph();
    const existingDatasetId = graph.datasetNode.config["datasetId"];
    if (typeof existingDatasetId === "string" && existingDatasetId.length > 0) {
      return { nodes, datasetId: existingDatasetId, graph };
    }

    if (
      graph.datasetNode.type !== "benchmark" ||
      typeof graph.datasetNode.config["benchmarkId"] !== "string"
    ) {
      throw new Error("Configure the benchmark node.");
    }

    const imported = await importBackendBenchmarkDataset(nodes, graph.datasetNode);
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
    if (typeof existingDatasetId === "string" && existingDatasetId.length > 0) {
      return { nodes: nodeList, datasetId: existingDatasetId };
    }

    if (typeof benchmarkNode.config["benchmarkId"] !== "string") {
      return { nodes: nodeList, datasetId: undefined };
    }

    return importBackendBenchmarkDataset(nodeList, benchmarkNode);
  }

  async function testSelectedNode() {
    if (!selectedNode) return;
    setTestingNodeId(selectedNode.id);
    setError(null);
    setStatus(null);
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

      const connectorNode = testNodes.find((node) => node.type === "connector");
      const result = await testEvalPipeline({
        nodes: buildApiNodes(testNodes),
        edges,
        targetNodeId: selectedNode.id,
        datasetId,
        connectorId:
          typeof connectorNode?.config["connectorId"] === "string"
            ? connectorNode.config["connectorId"]
            : undefined,
      });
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
    } catch (err) {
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
    } finally {
      setTestingNodeId(null);
    }
  }

  async function saveAndRunPipeline() {
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    setRunning(true);
    setError(null);
    setStatus(null);
    setRunResult(null);
    try {
      const prepared = await prepareNodesForRun();
      const graph = prepared.graph;
      const { graph: _graph, ...input } = buildPipelineInput(prepared.nodes);
      const pipeline =
        createdPipeline && prepared.nodes === nodes
          ? createdPipeline
          : await createEvalPipeline(input);
      if (!pipeline) return;
      const result = await runEvalPipeline(pipeline.id, {
        datasetId: prepared.datasetId,
        connectorId: String(graph.connectorNode.config["connectorId"]),
        agentVersion:
          typeof graph.evaluatorNode.config["agentVersion"] === "string"
            ? graph.evaluatorNode.config["agentVersion"]
            : "visual-pipeline-v1",
        metrics: {
          overall: asMetrics(graph.evaluatorNode.config),
        },
      }, { signal: abortController.signal });
      setRunResult(result);
      setStatus("Pipeline run completed.");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setStatus("Pipeline run stopped.");
      } else {
        setError(err instanceof Error ? err.message : "Pipeline run failed.");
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
    setStatus("Stopping pipeline run...");
  }

  function renderNodeConfig() {
    if (!selectedNode) {
      return (
        <p className="text-sm text-gray-500">
          Select a node to configure its inputs.
        </p>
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

    if (selectedNode.type === "connector") {
      const connector = connectors.find(
        (item) => item.id === selectedNode.config["connectorId"],
      );
      const payloadTemplateText = payloadTextFromNode(selectedNode, connector);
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
              Connector
            </span>
            <select
              value={String(selectedNode.config["connectorId"] ?? "")}
              onChange={(event) => {
                const next = connectors.find(
                  (item) => item.id === event.target.value,
                );
                updateNode(selectedNode.id, {
                  label: next?.name ?? selectedNode.label,
                  config: {
                    ...selectedNode.config,
                    connectorId: event.target.value,
                    responsePath: next?.config.responsePath ?? null,
                    timeoutMs: next?.config.timeoutMs,
                    retries: next?.config.retries,
                    payloadTemplateText:
                      selectedNode.config["payloadTemplateText"] ??
                      payloadTextFromConnector(next),
                  },
                });
              }}
              className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
            >
              <option value="">Select connector</option>
              {connectors.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600">
            {connectorLabel(connector)}
          </div>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">
              Response path
            </span>
            <Input
              value={String(
                selectedNode.config["responsePath"] ??
                  connector?.config.responsePath ??
                  "",
              )}
              onChange={(event) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  responsePath: event.target.value.trim() || null,
                })
              }
              placeholder="results.0.answer"
            />
          </label>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-gray-700">
                Payload template
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  updateNodeConfig(selectedNode.id, {
                    ...selectedNode.config,
                    payloadTemplateText: DEFAULT_BIRD_PAYLOAD,
                  })
                }
              >
                BIRD mapping
              </Button>
            </div>
            <textarea
              value={payloadTemplateText}
              onChange={(event) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  payloadTemplateText: event.target.value,
                })
              }
              spellCheck={false}
              className="min-h-[260px] w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 font-mono text-xs leading-5 text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
            />
            <div className="rounded-md border border-blue-100 bg-blue-50 p-3 text-xs leading-5 text-blue-900">
              Available row variables include{" "}
              <code>{"{{benchmark.question}}"}</code>,{" "}
              <code>{"{{benchmark.databaseId}}"}</code>,{" "}
              <code>{"{{benchmark.sqlitePath}}"}</code>,{" "}
              <code>{"{{benchmark.split}}"}</code>,{" "}
              <code>{"{{benchmark.evidence}}"}</code>,{" "}
              <code>{"{{benchmark.goldenSql}}"}</code>,{" "}
              <code>{"{{code.datasources}}"}</code>,{" "}
              <code>{"{{code.datasource}}"}</code>,{" "}
              <code>{"{{input.question}}"}</code>, and{" "}
              <code>{"{{metadata.birdDbId}}"}</code>.
            </div>
          </div>
        </div>
      );
    }

    if (selectedNode.type === "code") {
      const codeMode = String(
        selectedNode.config["mode"] ?? "custom_javascript",
      );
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
              Transform
            </span>
            <select
              value={codeMode}
              onChange={(event) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  mode: event.target.value,
                  ...(event.target.value === "custom_javascript" &&
                  typeof selectedNode.config["code"] !== "string"
                    ? { code: DEFAULT_CODE_NODE_SCRIPT }
                    : {}),
                })
              }
              className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
            >
              <option value="custom_javascript">
                Custom JavaScript transform
              </option>
              <option value="bird_sqlite_to_qwery_duckdb">
                BIRD SQLite path descriptor
              </option>
            </select>
          </label>
          {codeMode === "custom_javascript" ? (
            <label className="space-y-1.5">
              <span className="text-sm font-medium text-gray-700">
                Code
              </span>
              <textarea
                value={String(
                  selectedNode.config["code"] ?? DEFAULT_CODE_NODE_SCRIPT,
                )}
                onChange={(event) =>
                  updateNodeConfig(selectedNode.id, {
                    ...selectedNode.config,
                    code: event.target.value,
                  })
                }
                spellCheck={false}
                className="min-h-[360px] w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 font-mono text-xs leading-5 text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
              />
            </label>
          ) : (
            <label className="space-y-1.5">
              <span className="text-sm font-medium text-gray-700">
                Datasource name prefix
              </span>
              <Input
                value={String(selectedNode.config["namePrefix"] ?? "BIRD")}
                onChange={(event) =>
                  updateNodeConfig(selectedNode.id, {
                    ...selectedNode.config,
                    namePrefix: event.target.value,
                  })
                }
              />
            </label>
          )}
          <div className="rounded-md border border-blue-100 bg-blue-50 p-3 text-xs leading-5 text-blue-900">
            Use <code>context.benchmark.sqlitePath</code> as the input path.
            Call <code>helpers.buildDuckDbFromSQLite</code> to copy schema,
            rows, and foreign keys into DuckDB. Return an object such as{" "}
            <code>{"{ duckdbPath, datasources }"}</code>;
            returned fields become <code>{"{{code.duckdbPath}}"}</code> and{" "}
            <code>{"{{code.datasources}}"}</code>.
          </div>
        </div>
      );
    }

    if (selectedNode.type === "evaluator") {
      const metrics = asMetrics(selectedNode.config);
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
              Agent version
            </span>
            <Input
              value={String(
                selectedNode.config["agentVersion"] ?? "visual-pipeline-v1",
              )}
              onChange={(event) =>
                updateNodeConfig(selectedNode.id, {
                  ...selectedNode.config,
                  agentVersion: event.target.value,
                })
              }
            />
          </label>
          <div className="grid gap-2">
            {OVERALL_METRICS.map((metric) => {
              const checked = metrics.includes(metric.id);
              return (
                <label
                  key={metric.id}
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
                        ? metrics.filter((item) => item !== metric.id)
                        : [...metrics, metric.id];
                      updateNodeConfig(
                        selectedNode.id,
                        updateMetrics(selectedNode.config, nextMetrics),
                      );
                    }}
                    className="h-4 w-4 rounded border-gray-300"
                  />
                  <span>{metric.label}</span>
                </label>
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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium uppercase tracking-wide text-gray-500">
            Evaluation Pipelines
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-gray-950">
            Pipeline Canvas
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={savePipeline} disabled={saving}>
            <Save className="mr-2 h-4 w-4" />
            {saving ? "Saving" : "Create"}
          </Button>
          <Button onClick={saveAndRunPipeline} disabled={saving || running}>
            <Play className="mr-2 h-4 w-4" />
            {running ? "Running" : "Create And Run"}
          </Button>
          {running ? (
            <Button variant="destructive" onClick={stopPipelineRun}>
              <Square className="mr-2 h-4 w-4" />
              Stop
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid min-h-[720px] gap-4 xl:grid-cols-[230px_minmax(0,1fr)_340px]">
        <aside className="rounded-md border border-gray-200 bg-white">
          <div className="border-b border-gray-200 px-4 py-3">
            <p className="text-sm font-semibold text-gray-900">Nodes</p>
          </div>
          <div className="space-y-2 p-3">
            {PALETTE.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.type}
                  draggable
                  type="button"
                  onDragStart={(event) => onPaletteDragStart(event, item.type)}
                  onClick={() => addNode(item.type, 60, 64 + nodes.length * 74)}
                  className="flex w-full items-center gap-3 rounded-md border border-gray-200 bg-white px-3 py-3 text-left text-sm text-gray-800 transition hover:border-gray-300 hover:bg-gray-50"
                >
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-gray-900 text-white">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
          <div className="border-t border-gray-200 px-4 py-3">
            <p className="text-sm font-semibold text-gray-900">Saved</p>
            <div className="mt-3 space-y-2">
              {pipelines.slice(0, 4).map((pipeline) => (
                <div
                  key={pipeline.id}
                  className="rounded-md border border-gray-200 bg-gray-50 p-3"
                >
                  <p className="truncate text-sm font-medium text-gray-900">
                    {pipeline.name}
                  </p>
                  <p className="mt-1 text-xs text-gray-500">
                    {pipeline.nodes.length} nodes
                  </p>
                </div>
              ))}
              {pipelines.length === 0 ? (
                <p className="text-sm text-gray-500">No pipelines yet.</p>
              ) : null}
            </div>
          </div>
        </aside>

        <section className="overflow-hidden rounded-md border border-gray-200 bg-white">
          <div className="flex flex-wrap items-center gap-3 border-b border-gray-200 px-4 py-3">
            <Input
              value={pipelineName}
              onChange={(event) => {
                setPipelineName(event.target.value);
                setCreatedPipeline(null);
              }}
              className="max-w-[280px]"
            />
            <Input
              value={projectId}
              onChange={(event) => {
                setProjectId(event.target.value);
                setCreatedPipeline(null);
              }}
              className="max-w-[180px]"
            />
            {connectingFromId ? (
              <Badge className="bg-amber-100 text-amber-800">
                Connecting from {nodes.find((node) => node.id === connectingFromId)?.label}
              </Badge>
            ) : null}
          </div>
          <div
            ref={canvasRef}
            onDragOver={(event) => event.preventDefault()}
            onDrop={onCanvasDrop}
            className="relative h-[650px] overflow-auto bg-[linear-gradient(#f1f5f9_1px,transparent_1px),linear-gradient(90deg,#f1f5f9_1px,transparent_1px)] bg-[size:24px_24px]"
          >
            {nodes.length === 0 ? (
              <div className="absolute left-1/2 top-1/2 w-[340px] -translate-x-1/2 -translate-y-1/2 rounded-md border border-dashed border-gray-300 bg-white/90 p-6 text-center">
                <GitBranch className="mx-auto h-8 w-8 text-gray-400" />
                <p className="mt-3 text-sm font-medium text-gray-900">
                  Blank pipeline
                </p>
                <p className="mt-1 text-sm text-gray-500">
                  Drag nodes here, then connect and configure them.
                </p>
              </div>
            ) : null}

            <svg className="pointer-events-none absolute inset-0 h-full w-full">
              {edges.map((edge) => {
                const from = nodes.find((node) => node.id === edge.from);
                const to = nodes.find((node) => node.id === edge.to);
                if (!from || !to) return null;
                const x1 = from.x + 192;
                const y1 = from.y + 36;
                const x2 = to.x;
                const y2 = to.y + 36;
                const mid = Math.max(40, Math.abs(x2 - x1) / 2);
                return (
                  <path
                    key={edge.id}
                    d={`M ${x1} ${y1} C ${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke="#64748b"
                    strokeWidth="2"
                  />
                );
              })}
            </svg>

            {nodes.map((node) => {
              const Icon = nodeIcon(node.type);
              const selected = selectedNodeId === node.id;
              const testState = nodeTestStates[node.id];
              return (
                <div
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData(
                      "application/qwery-existing-node",
                      node.id,
                    );
                  }}
                  onClick={() => setSelectedNodeId(node.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") setSelectedNodeId(node.id);
                  }}
                  className={cn(
                    "absolute w-48 rounded-md border bg-white p-3 shadow-sm transition",
                    testState?.status === "success" &&
                      "border-emerald-400 bg-emerald-50 ring-2 ring-emerald-100",
                    testState?.status === "error" &&
                      "border-red-400 bg-red-50 ring-2 ring-red-100",
                    testState?.status === "skipped" &&
                      "border-gray-300 bg-gray-50 opacity-75",
                    !testState && selected
                      ? "border-gray-900 ring-2 ring-gray-200"
                      : !testState
                        ? "border-gray-200 hover:border-gray-300"
                        : "",
                  )}
                  style={{ left: node.x, top: node.y }}
                >
                  <button
                    type="button"
                    aria-label={`Connect into ${node.label}`}
                    title="Connect input"
                    onClick={(event) => {
                      event.stopPropagation();
                      finishConnection(node.id);
                    }}
                    className={cn(
                      "absolute left-[-7px] top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border-2 border-white shadow-sm transition",
                      connectingFromId && connectingFromId !== node.id
                        ? "bg-emerald-500 hover:bg-emerald-600"
                        : "bg-gray-300 hover:bg-gray-400",
                    )}
                  />
                  <button
                    type="button"
                    aria-label={`Connect from ${node.label}`}
                    title="Connect output"
                    onClick={(event) => {
                      event.stopPropagation();
                      startConnection(node.id);
                    }}
                    className={cn(
                      "absolute right-[-7px] top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border-2 border-white shadow-sm transition",
                      connectingFromId === node.id
                        ? "bg-amber-500 ring-2 ring-amber-200"
                        : "bg-gray-900 hover:bg-gray-700",
                    )}
                  />
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-gray-900 text-white">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-gray-900">
                        {node.label}
                      </p>
                      <p className="text-xs text-gray-500">{node.type}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    {testState ? (
                      <Badge
                        className={
                          testState.status === "success"
                            ? "bg-emerald-100 text-emerald-700"
                            : testState.status === "error"
                              ? "bg-red-100 text-red-700"
                              : "bg-gray-100 text-gray-600"
                        }
                      >
                        {testState.status}
                      </Badge>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        deleteNode(node.id);
                      }}
                      className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <aside className="space-y-4">
          <section className="rounded-md border border-gray-200 bg-white">
            <div className="border-b border-gray-200 px-4 py-3">
              <p className="text-sm font-semibold text-gray-900">Config</p>
            </div>
            <div className="space-y-4 p-4">
              {renderNodeConfig()}
              {selectedNode ? (
                <div className="border-t border-gray-200 pt-4">
                  <Button
                    variant="outline"
                    onClick={testSelectedNode}
                    disabled={testingNodeId !== null}
                    className="w-full"
                  >
                    <Play className="mr-2 h-4 w-4" />
                    {testingNodeId === selectedNode.id
                      ? "Testing"
                      : "Test This Node"}
                  </Button>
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
                        <pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-words">
                          {previewJson(nodeTestStates[selectedNode.id]?.output)}
                        </pre>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>

          <section className="rounded-md border border-gray-200 bg-white">
            <div className="border-b border-gray-200 px-4 py-3">
              <p className="text-sm font-semibold text-gray-900">Wires</p>
            </div>
            <div className="space-y-2 p-4">
              {edges.map((edge) => {
                const from = nodes.find((node) => node.id === edge.from);
                const to = nodes.find((node) => node.id === edge.to);
                return (
                  <div
                    key={edge.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700"
                  >
                    <span className="truncate">
                      {from?.label ?? edge.from} → {to?.label ?? edge.to}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeEdge(edge.id)}
                      className="text-gray-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
              {edges.length === 0 ? (
                <p className="text-sm text-gray-500">No wires yet.</p>
              ) : null}
            </div>
          </section>

          {status ? (
            <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
              <span>{status}</span>
            </div>
          ) : null}

          {error ? (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {error}
            </div>
          ) : null}

          {createdPipeline ? (
            <section className="rounded-md border border-gray-200 bg-white p-4">
              <p className="text-sm font-semibold text-gray-900">
                {createdPipeline.name}
              </p>
              <p className="mt-1 break-all text-xs text-gray-500">
                {createdPipeline.id}
              </p>
            </section>
          ) : null}

          {runResult ? (
            <section className="rounded-md border border-gray-200 bg-white p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-gray-900">Run result</p>
                <a
                  href={resultHref(runResult.run.id)}
                  className="text-xs font-medium text-gray-600 hover:text-gray-950"
                >
                  Open
                </a>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Badge>Total {runResult.execution.total}</Badge>
                <Badge>Passed {runResult.execution.passed}</Badge>
                <Badge>Failed {runResult.execution.failed}</Badge>
                <Badge>Avg {runResult.execution.avgScore}</Badge>
              </div>
              <div className="mt-4 max-h-56 space-y-2 overflow-auto">
                {runResult.execution.results.slice(0, 8).map((result) => (
                  <div
                    key={result.exampleId}
                    className="rounded-md border border-gray-200 bg-gray-50 p-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-medium text-gray-900">
                        {result.exampleId}
                      </p>
                      <Badge
                        className={
                          result.passed
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-red-100 text-red-700"
                        }
                      >
                        {result.score}
                      </Badge>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-gray-500">
                      {result.generatedOutput || result.error || "No output"}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
