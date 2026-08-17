"use client";

import { AgentGraphFlowNode } from "@/components/observability/agent-graph/AgentGraphFlowNode";
import { layoutPathGraph } from "@/lib/agent-graph/path-flow";
import type { AgentGraphModel } from "@/lib/agent-graph/types";

type PathFlowExplorerProps = {
  model: AgentGraphModel;
  selectedNodeId: string | null;
  showPercent: boolean;
  onSelectNode: (nodeId: string | null) => void;
};

export function PathFlowExplorer({
  model,
  selectedNodeId,
  showPercent,
  onSelectNode,
}: PathFlowExplorerProps) {
  const graph = layoutPathGraph(model);
  const dominant = model.insight.commonPaths[0];

  if (graph.nodes.length === 0) {
    return (
      <div className="px-4 py-10 text-sm text-slate-500" data-test="agent-graph-canvas">
        No execution path in this window.
      </div>
    );
  }

  return (
    <div className="bg-[#f8fafc]" data-test="agent-graph-canvas">
      {dominant ? (
        <p className="px-5 py-2 text-[12px] text-slate-500">
          Bold blue is the dominant path
          {showPercent ? ` (${Math.round(dominant.share * 100)}% of traces)` : ""}.
        </p>
      ) : null}
      <div className="overflow-auto">
        <div className="relative mx-auto" style={{ width: graph.width, height: Math.max(280, graph.height) }}>
          <svg width={graph.width} height={Math.max(280, graph.height)} className="absolute inset-0" aria-hidden>
            {graph.edges.map((edge) => (
              <path
                key={edge.id}
                d={edge.path}
                fill="none"
                stroke={edge.color}
                strokeWidth={edge.width}
                strokeLinecap="round"
                strokeOpacity={edge.opacity}
              />
            ))}
          </svg>
          {showPercent
            ? graph.edges.map((edge) => (
                <span
                  key={`${edge.id}-label`}
                  className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-md bg-white px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ring-1 ring-slate-200/80 ${
                    edge.onPath ? "text-blue-700" : "text-slate-600"
                  }`}
                  style={{ left: edge.labelX, top: edge.labelY }}
                >
                  {edge.label}
                </span>
              ))
            : null}
          {graph.nodes.map((item) => (
            <button
              key={item.node.id}
              type="button"
              className="absolute text-left"
              style={{ left: item.x, top: item.y, width: item.width, height: item.height }}
              onClick={() => onSelectNode(item.node.id)}
            >
              <AgentGraphFlowNode
                node={item.node}
                selected={selectedNodeId === item.node.id}
                terminal={item.terminal}
                onPath={item.onPath}
              />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
