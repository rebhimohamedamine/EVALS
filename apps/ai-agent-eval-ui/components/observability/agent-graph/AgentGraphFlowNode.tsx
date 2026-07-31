"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";

import { cn } from "@/lib/utils";
import type { AgentGraphFlowNodeData } from "@/lib/agent-graph/layout";
import type { AgentGraphNodeKind } from "@/lib/agent-graph/types";

type AgentGraphFlowNodeType = Node<AgentGraphFlowNodeData, "agentGraph">;

const KIND_STYLES: Record<AgentGraphNodeKind, { ring: string; bg: string; text: string }> = {
  user: { ring: "border-slate-200", bg: "bg-white", text: "text-slate-900" },
  agent: { ring: "border-slate-900", bg: "bg-slate-900", text: "text-white" },
  llm: { ring: "border-amber-300", bg: "bg-amber-50", text: "text-slate-900" },
  tool: { ring: "border-teal-300", bg: "bg-teal-50", text: "text-slate-900" },
  retrieval: { ring: "border-emerald-300", bg: "bg-emerald-50", text: "text-slate-900" },
};

export function AgentGraphFlowNode({ data, selected }: NodeProps<AgentGraphFlowNodeType>) {
  const style = KIND_STYLES[data.kind] ?? KIND_STYLES.tool;
  const showError = data.errorRate > 0;
  const volume =
    data.kind === "tool" || data.kind === "retrieval"
      ? data.count.toLocaleString()
      : null;

  return (
    <div
      className={cn(
        "w-[176px] rounded-xl border px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.06)] transition-shadow",
        style.ring,
        style.bg,
        data.onPath ? "border-2" : "border opacity-55",
        selected ? "shadow-md ring-2 ring-slate-900/15" : "",
        showError && data.errorRate >= 0.08 ? "!border-red-500" : "",
      )}
      data-test="agent-graph-node"
    >
      <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-0 !bg-slate-400" />
      <div className="flex items-start justify-between gap-2">
        <p className={cn("min-w-0 truncate text-[15px] font-semibold leading-5", style.text)} title={data.label}>
          {data.label}
        </p>
        {showError ? (
          <span className="shrink-0 text-[11px] font-semibold text-red-600">
            {Math.round(data.errorRate * 100)}%
          </span>
        ) : volume ? (
          <span className="shrink-0 text-[11px] font-medium text-slate-500">{volume}</span>
        ) : null}
      </div>
      <p
        className={cn(
          "mt-0.5 text-[11px] capitalize",
          data.kind === "agent" ? "text-slate-400" : "text-slate-500",
        )}
      >
        {data.kind}
      </p>
      <Handle type="source" position={Position.Right} className="!h-2 !w-2 !border-0 !bg-slate-400" />
    </div>
  );
}
