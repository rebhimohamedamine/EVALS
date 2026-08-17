"use client";

import {
  Bot,
  Check,
  Database,
  Play,
  Search,
  Sparkles,
  User,
  Wrench,
} from "lucide-react";

import { cn } from "@/lib/utils";
import type { AgentGraphNode, AgentGraphNodeKind } from "@/lib/agent-graph/types";

type Tone = "lilac" | "blue" | "green" | "amber" | "gray";

const TONE: Record<Tone, { wrap: string; icon: string }> = {
  lilac: { wrap: "border-[#ddd6fe] bg-[#f5f3ff]", icon: "bg-[#ede9fe] text-[#7c3aed]" },
  blue: { wrap: "border-[#bfdbfe] bg-[#eff6ff]", icon: "bg-[#dbeafe] text-[#2563eb]" },
  green: { wrap: "border-[#a7f3d0] bg-[#ecfdf5]", icon: "bg-[#d1fae5] text-[#059669]" },
  amber: { wrap: "border-[#fde68a] bg-[#fffbeb]", icon: "bg-[#fef3c7] text-[#d97706]" },
  gray: { wrap: "border-slate-200 bg-white", icon: "bg-slate-100 text-slate-500" },
};

function toneFor(kind: AgentGraphNodeKind, terminal: boolean): Tone {
  if (kind === "user" || kind === "agent") return "lilac";
  if (kind === "llm") return "blue";
  if (kind === "retrieval") return "green";
  if (terminal) return "amber";
  return "green";
}

function iconFor(kind: AgentGraphNodeKind, label: string, terminal: boolean) {
  if (kind === "user") return User;
  if (kind === "agent") return Bot;
  if (kind === "llm") return Sparkles;
  if (kind === "retrieval" || /retriev|search/i.test(label)) {
    return /search/i.test(label) ? Search : Database;
  }
  if (terminal) return /answer|final|done/i.test(label) ? Check : Play;
  return Wrench;
}

export function AgentGraphFlowNode({
  node,
  selected,
  terminal,
  onPath,
}: {
  node: AgentGraphNode;
  selected: boolean;
  terminal: boolean;
  onPath: boolean;
}) {
  const tone = toneFor(node.kind, terminal);
  const Icon = iconFor(node.kind, node.label, terminal);
  const failRate = node.count > 0 ? node.errorCount / node.count : 0;
  const countLabel =
    node.kind === "tool" || node.kind === "retrieval"
      ? `${node.count.toLocaleString()} calls`
      : node.count.toLocaleString();

  return (
    <div
      className={cn(
        "relative w-[156px] rounded-2xl border px-3 py-2.5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.05)]",
        TONE[tone].wrap,
        onPath ? "border-2" : "",
        selected ? "ring-2 ring-blue-500/25" : "",
      )}
      data-test="agent-graph-node"
    >
      <div className="flex items-center gap-2.5">
        <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-xl", TONE[tone].icon)}>
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold leading-4 text-slate-900">{node.label}</p>
          <p className="mt-0.5 text-[11px] tabular-nums text-slate-500">{countLabel}</p>
        </div>
      </div>
      {failRate > 0 ? (
        <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-semibold text-white">
          {Math.round(failRate * 100)}% fail
        </span>
      ) : null}
    </div>
  );
}

export function pathChipTone(kind: AgentGraphNodeKind | undefined, terminal: boolean): Tone {
  if (kind === "user" || kind === "agent") return "lilac";
  if (kind === "llm") return "blue";
  if (kind === "retrieval") return "green";
  if (terminal) return "amber";
  return "green";
}
