import type { EvalPipelineNodeType } from "@/types/nocode-pipeline";

export type PipelinePortField = {
  id: string;
  label: string;
  type: "str" | "object" | "list" | "bool" | "float";
};

export const WORKFLOW_NODE_WIDTH = 248;
export const WORKFLOW_NODE_HEADER_HEIGHT = 44;
export const WORKFLOW_NODE_SECTION_LABEL_HEIGHT = 22;
export const WORKFLOW_NODE_ROW_HEIGHT = 28;
export const WORKFLOW_NODE_PADDING = 10;

type WorkflowInputConfig = {
  name?: string;
  type?: string;
};

export function deriveDatasetOutputFields(params: {
  kind: "dataset" | "benchmark" | "backend-benchmark";
}): PipelinePortField[] {
  if (params.kind === "benchmark" || params.kind === "backend-benchmark") {
    return [
      { id: "cases", label: "cases", type: "list" },
      { id: "question", label: "question", type: "str" },
      { id: "input", label: "input", type: "str" },
      { id: "groundTruth", label: "groundTruth", type: "str" },
      { id: "goldenOutput", label: "goldenOutput", type: "str" },
      { id: "evidence", label: "evidence", type: "str" },
      { id: "difficulty", label: "difficulty", type: "str" },
      { id: "databaseId", label: "databaseId", type: "str" },
      { id: "sqlitePath", label: "sqlitePath", type: "str" },
      { id: "metadata", label: "metadata", type: "object" },
    ];
  }

  return [
    { id: "cases", label: "cases", type: "list" },
    { id: "input", label: "input", type: "str" },
    { id: "goldenOutput", label: "goldenOutput", type: "str" },
    { id: "groundTruth", label: "groundTruth", type: "str" },
    { id: "context", label: "context", type: "str" },
    { id: "metadata", label: "metadata", type: "object" },
  ];
}

function resolveStoredDatasetOutputFields(
  config?: Record<string, unknown>,
): PipelinePortField[] | null {
  const stored = config?.["datasetOutputFields"];
  if (!Array.isArray(stored) || stored.length === 0) return null;
  return stored
    .map((field) => {
      if (!field || typeof field !== "object") return null;
      const record = field as Record<string, unknown>;
      const id = typeof record.id === "string" ? record.id.trim() : "";
      const label = typeof record.label === "string" ? record.label.trim() : id;
      const type = record.type;
      if (!id) return null;
      if (type !== "str" && type !== "object" && type !== "list" && type !== "bool" && type !== "float") {
        return { id, label: label || id, type: "str" as const };
      }
      return { id, label: label || id, type };
    })
    .filter((field): field is PipelinePortField => field !== null);
}

function resolveEntryDatasetOutputFields(
  config?: Record<string, unknown>,
): PipelinePortField[] {
  const stored = resolveStoredDatasetOutputFields(config);
  if (stored && stored.length > 0) return stored;

  const isBenchmark =
    typeof config?.["benchmarkId"] === "string" ||
    config?.["source"] === "benchmark";
  return deriveDatasetOutputFields({
    kind: isBenchmark ? "benchmark" : "dataset",
  });
}

export function getEntryPortFields(config?: Record<string, unknown>): {
  inputs: PipelinePortField[];
  outputs: PipelinePortField[];
} {
  const hasDataset =
    (typeof config?.["datasetId"] === "string" && config["datasetId"].length > 0) ||
    (typeof config?.["benchmarkId"] === "string" && config["benchmarkId"].length > 0);

  if (hasDataset) {
    return {
      inputs: [],
      outputs: resolveEntryDatasetOutputFields(config),
    };
  }

  const workflowInputs = Array.isArray(config?.["workflowInputs"])
    ? (config["workflowInputs"] as WorkflowInputConfig[])
    : [{ name: "input", type: "str" }];

  return {
    inputs: [],
    outputs: workflowInputs.map((input, index) => {
      const name =
        String(input.name ?? `input_${index + 1}`).trim() || `input_${index + 1}`;
      return {
        id: name,
        label: name,
        type: workflowInputType(input.type),
      };
    }),
  };
}

function workflowInputType(type?: string): PipelinePortField["type"] {
  if (type === "str" || type === "text") return "str";
  if (type === "float" || type === "number") return "float";
  if (type === "bool" || type === "boolean") return "bool";
  if (type === "list") return "list";
  return "object";
}

export function portTypeLabel(type: PipelinePortField["type"]): string {
  if (type === "str") return "T";
  if (type === "float") return "#";
  if (type === "bool") return "?";
  if (type === "list") return "[]";
  return "{}";
}

export function isLoopIterationPort(fromPort?: string): boolean {
  return fromPort !== "done";
}

export function normalizeLoopEdges<
  T extends { from: string; fromPort?: string },
>(nodes: Array<{ id: string; type: string }>, edges: T[]): T[] {
  const loopIds = new Set(
    nodes.filter((node) => node.type === "loop").map((node) => node.id),
  );
  return edges.map((edge) => {
    if (!loopIds.has(edge.from)) return edge;
    const fromPort = edge.fromPort && edge.fromPort !== "default" ? edge.fromPort : "loop";
    if (fromPort === edge.fromPort) return edge;
    return { ...edge, fromPort };
  });
}

export function getNodePortFields(
  type: EvalPipelineNodeType,
  config?: Record<string, unknown>,
): {
  inputs: PipelinePortField[];
  outputs: PipelinePortField[];
} {
  switch (type) {
    case "entry":
      return getEntryPortFields(config);
    case "trigger":
      return {
        inputs: [],
        outputs: [{ id: "default", label: "trigger", type: "object" }],
      };
    case "dataset":
    case "benchmark":
      return {
        inputs: [],
        outputs: [
          { id: "cases", label: "cases", type: "list" },
          { id: "example", label: "example", type: "object" },
          { id: "benchmark", label: "benchmark", type: "object" },
        ],
      };
    case "file_reader":
      return {
        inputs: [],
        outputs: [{ id: "default", label: "records", type: "list" }],
      };
    case "loop":
      return {
        inputs: [{ id: "default", label: "input", type: "object" }],
        outputs: [
          { id: "loop", label: "loop", type: "object" },
          { id: "done", label: "done", type: "object" },
        ],
      };
    case "code":
      return {
        inputs: [{ id: "default", label: "input", type: "object" }],
        outputs: [{ id: "default", label: "output", type: "object" }],
      };
    case "connector":
    case "agent":
      return {
        inputs: [{ id: "default", label: "input", type: "object" }],
        outputs: [{ id: "default", label: "output", type: "object" }],
      };
    case "evaluator":
      return {
        inputs: [{ id: "default", label: "input", type: "object" }],
        outputs: [
          { id: "default", label: "result", type: "object" },
          { id: "score", label: "score", type: "float" },
          { id: "passed", label: "passed", type: "bool" },
        ],
      };
    case "aggregator":
      return {
        inputs: [{ id: "default", label: "results", type: "list" }],
        outputs: [{ id: "default", label: "summary", type: "object" }],
      };
    default:
      return {
        inputs: [{ id: "default", label: "input", type: "object" }],
        outputs: [{ id: "default", label: "output", type: "object" }],
      };
  }
}

export function getWorkflowNodeHeight(
  type: EvalPipelineNodeType,
  config?: Record<string, unknown>,
): number {
  const { inputs, outputs } = getNodePortFields(type, config);
  let height = WORKFLOW_NODE_HEADER_HEIGHT + WORKFLOW_NODE_PADDING;
  if (inputs.length > 0) {
    height += WORKFLOW_NODE_SECTION_LABEL_HEIGHT + inputs.length * WORKFLOW_NODE_ROW_HEIGHT;
  }
  if (outputs.length > 0) {
    height += WORKFLOW_NODE_SECTION_LABEL_HEIGHT + outputs.length * WORKFLOW_NODE_ROW_HEIGHT;
  }
  return height + WORKFLOW_NODE_PADDING;
}

export function getInputPortY(
  nodeY: number,
  type: EvalPipelineNodeType,
  portId: string,
  config?: Record<string, unknown>,
): number {
  const { inputs, outputs } = getNodePortFields(type, config);
  const index = inputs.findIndex((field) => field.id === portId);
  if (index < 0) return nodeY + WORKFLOW_NODE_HEADER_HEIGHT / 2;
  let offset = WORKFLOW_NODE_HEADER_HEIGHT + WORKFLOW_NODE_PADDING;
  if (outputs.length > 0) {
    offset += WORKFLOW_NODE_SECTION_LABEL_HEIGHT + outputs.length * WORKFLOW_NODE_ROW_HEIGHT;
  }
  offset += WORKFLOW_NODE_SECTION_LABEL_HEIGHT;
  return nodeY + offset + index * WORKFLOW_NODE_ROW_HEIGHT + WORKFLOW_NODE_ROW_HEIGHT / 2;
}

export function getOutputPortY(
  nodeY: number,
  type: EvalPipelineNodeType,
  portId: string,
  config?: Record<string, unknown>,
): number {
  const { outputs } = getNodePortFields(type, config);
  const index = outputs.findIndex((field) => field.id === portId);
  if (index < 0) return nodeY + WORKFLOW_NODE_HEADER_HEIGHT / 2;
  const base =
    nodeY +
    WORKFLOW_NODE_HEADER_HEIGHT +
    WORKFLOW_NODE_PADDING +
    WORKFLOW_NODE_SECTION_LABEL_HEIGHT;
  return base + index * WORKFLOW_NODE_ROW_HEIGHT + WORKFLOW_NODE_ROW_HEIGHT / 2;
}

export function connectionBezierPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): string {
  const mid = Math.max(48, Math.abs(x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2} ${y2}`;
}
