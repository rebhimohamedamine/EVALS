"use client";

import { useMemo } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  type Node,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { toFlowElements, type AgentGraphFlowNodeData } from "@/lib/agent-graph/layout";
import type { AgentGraphModel } from "@/lib/agent-graph/types";

import { AgentGraphFlowNode } from "./AgentGraphFlowNode";

const nodeTypes: NodeTypes = {
  agentGraph: AgentGraphFlowNode,
};

type AgentGraphCanvasProps = {
  model: AgentGraphModel;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
};

function AgentGraphCanvasInner({ model, selectedNodeId, onSelectNode }: AgentGraphCanvasProps) {
  const { nodes, edges } = useMemo(() => toFlowElements(model), [model]);

  const paintedNodes = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        selected: node.id === selectedNodeId,
      })),
    [nodes, selectedNodeId],
  );

  return (
    <div
      className="h-[440px] w-full overflow-hidden rounded-xl border border-slate-200 bg-white"
      data-test="agent-graph-canvas"
    >
      <ReactFlow
        nodes={paintedNodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.28 }}
        minZoom={0.4}
        maxZoom={1.25}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
        panOnDrag
        zoomOnScroll
        zoomOnPinch
        preventScrolling={false}
        proOptions={{ hideAttribution: true }}
        onNodeClick={(_, node: Node<AgentGraphFlowNodeData>) => onSelectNode(node.id)}
        onPaneClick={() => onSelectNode(null)}
      />
    </div>
  );
}

export function AgentGraphCanvas(props: AgentGraphCanvasProps) {
  return (
    <ReactFlowProvider>
      <AgentGraphCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
