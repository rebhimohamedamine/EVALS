import type { TraceStep } from "../../domain/trace";

export type ExecutionTreeNode = {
  id: string;
  name: string;
  type: TraceStep["type"];
  status: "ok" | "error";
  error: string | null;
  latencyMs: number;
  selfLatencyMs: number;
  children: ExecutionTreeNode[];
};

/**
 * Reshapes a trace's flat step list into a nested tree via `parentId`, and
 * computes each node's self-latency (its own latency minus its children's) —
 * the number that actually points at the slow step, not just a slow ancestor.
 */
export function buildExecutionTree(
  steps: readonly TraceStep[],
): ExecutionTreeNode[] {
  const childrenByParent = new Map<string | null, TraceStep[]>();
  for (const step of steps) {
    const siblings = childrenByParent.get(step.parentId) ?? [];
    siblings.push(step);
    childrenByParent.set(step.parentId, siblings);
  }
  for (const siblings of childrenByParent.values()) {
    siblings.sort((a, b) => a.sequence - b.sequence);
  }

  function toNode(step: TraceStep): ExecutionTreeNode {
    const children = (childrenByParent.get(step.id) ?? []).map(toNode);
    const childrenLatencyMs = children.reduce(
      (sum, child) => sum + child.latencyMs,
      0,
    );
    return {
      id: step.id,
      name: step.name,
      type: step.type,
      status: step.error ? "error" : "ok",
      error: step.error,
      latencyMs: step.latencyMs,
      selfLatencyMs: Math.max(0, step.latencyMs - childrenLatencyMs),
      children,
    };
  }

  return (childrenByParent.get(null) ?? []).map(toNode);
}
