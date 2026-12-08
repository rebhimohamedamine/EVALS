import type { AgentGraphModel, AgentGraphNode } from "@/lib/agent-graph/types";
import { formatCount, formatMs, formatPct } from "./format";
import type { AgentRoute, InsightRow, SummaryCell } from "./types";

function errorRate(node: AgentGraphNode) {
  return node.count > 0 ? node.errorCount / node.count : 0;
}

function avgMs(node: AgentGraphNode) {
  return node.count > 0 ? node.totalDurationMs / node.count : 0;
}

export function buildInsightRows(model: AgentGraphModel, route: AgentRoute): InsightRow[] {
  const rows: InsightRow[] = [];

  const failing = [...model.nodes]
    .filter((node) => node.kind !== "user" && node.errorCount > 0)
    .sort((a, b) => errorRate(b) - errorRate(a) || b.errorCount - a.errorCount)[0];
  if (failing) {
    rows.push({
      id: `fail:${failing.id}`,
      icon: "alert",
      headline: `${failing.label} has the highest failure rate`,
      detail: `${formatCount(failing.errorCount)} of ${formatCount(failing.count)} calls failed in this window`,
      metric: formatPct(errorRate(failing)),
      alert: true,
      nodeId: failing.id,
    });
  }

  const slowest = [...model.nodes]
    .filter((node) => node.kind !== "user" && node.count > 0 && !rows.some((row) => row.nodeId === node.id))
    .sort((a, b) => avgMs(b) - avgMs(a))[0];
  if (slowest) {
    rows.push({
      id: `slow:${slowest.id}`,
      icon: "clock",
      headline: `${slowest.label} is the slowest step`,
      detail: `Averages ${formatMs(avgMs(slowest))} per call across ${formatCount(slowest.count)} calls`,
      metric: formatMs(avgMs(slowest)),
      nodeId: slowest.id,
    });
  }

  if (route.traceCount > 0 && route.otherRoutesShare > 0) {
    rows.push({
      id: "off-main-path",
      icon: "fork",
      headline: "Most runs stay on the main path",
      detail: `${formatCount(route.otherRoutesCount)} runs took one of ${
        route.otherRoutes.length + route.moreRoutesCount
      } other routes instead`,
      metric: formatPct(route.otherRoutesShare),
    });
  }

  return rows.slice(0, 3);
}

export function buildSummaryCells(model: AgentGraphModel, route: AgentRoute): SummaryCell[] {
  const insight = model.insight;
  const failedCount = Math.round(insight.failureRate * insight.traceCount);

  return [
    {
      key: "runs",
      label: "Runs",
      value: formatCount(insight.traceCount),
      sub: "in this range",
      deltaLabel: "—",
    },
    {
      key: "on-main-path",
      label: "On main path",
      value: formatPct(route.dominantShare),
      sub: `${formatCount(route.dominantCount)} of ${formatCount(insight.traceCount)} runs`,
      deltaLabel: "—",
    },
    {
      key: "failure-rate",
      label: "Failure rate",
      value: formatPct(insight.failureRate),
      sub: insight.failureRate > 0 && insight.hotspotLabel ? `Mostly at ${insight.hotspotLabel}` : "No failures",
      alert: insight.failureRate > 0,
      deltaLabel: "—",
      deltaAlert: insight.failureRate > 0,
    },
    {
      key: "median-duration",
      label: "Median duration",
      value: "[— ms]",
      sub: failedCount > 0 ? `${formatCount(failedCount)} failed runs` : "Not reported yet",
      deltaLabel: "—",
    },
  ];
}
