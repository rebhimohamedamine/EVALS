import type {
  AlertCondition,
  AlertOperator,
  AlertRule,
  AlertTriggerType,
} from "../../domain/alert-rule";
import type { AlertRuleStore } from "../../infrastructure/persistence/alert-rule.store";
import type { AlertHistoryStore } from "../../infrastructure/persistence/alert-history.store";
import { publishDashboardEvent } from "../../infrastructure/events/dashboard-event-bus";
import {
  dispatchAlertWebhook,
  type AlertDispatchResult,
} from "./alert-dispatcher";
import {
  isCoreAlertMetric,
  readSnapshotMetric,
  type AlertWindowMetricsQuery,
  type AlertWindowSnapshot,
} from "./alert-window-metrics";

export type AlertEvalEvent =
  | {
      kind: "monitor.eval.completed";
      score: number;
      passed: boolean;
      monitorId: string;
      traceId: string;
    }
  | {
      kind: "eval.run.completed";
      score?: number;
      passed?: boolean;
      runId: string;
      status: string;
    }
  | {
      kind: "trace.completed";
      status: "completed" | "failed" | "running";
      traceId: string;
    }
  | {
      kind: "red_team.fail";
      runId: string;
      scenarioId: string;
    };

export async function evaluateAlertRulesForEvent(params: {
  projectId: string;
  streamId?: string;
  event: AlertEvalEvent;
  ruleStore: AlertRuleStore;
  historyStore: AlertHistoryStore;
  windowQuery: AlertWindowMetricsQuery;
  skipCooldown?: boolean;
  now?: Date;
  dispatch?: typeof dispatchAlertWebhook;
}): Promise<void> {
  const now = params.now ?? new Date();
  const rules = await params.ruleStore.list(params.projectId, params.streamId);
  const enabled = rules.filter((rule) => rule.enabled);
  const snapshots = new Map<number, AlertWindowSnapshot>();

  for (const rule of enabled) {
    const trigger = rule.triggerType ?? "metric.threshold";
    const needsWindow =
      trigger === "metric.threshold" || trigger === "error.rate.above";
    let snapshot: AlertWindowSnapshot | undefined;
    if (needsWindow) {
      const cached = snapshots.get(rule.windowMinutes);
      snapshot =
        cached ??
        (await params.windowQuery.queryWindow({
          projectId: params.projectId,
          windowMinutes: rule.windowMinutes,
          now,
        }));
      snapshots.set(rule.windowMinutes, snapshot);
    }

    if (!shouldFireRule(rule, params.event, snapshot)) continue;
    if (!params.skipCooldown && isCoolingDown(rule, now)) continue;

    const message = buildAlertMessage(rule, params.event, snapshot);
    const dispatch = params.dispatch ?? dispatchAlertWebhook;
    let webhookStatus: "sent" | "failed" | "skipped" = "skipped";
    let webhookError: string | undefined;
    if (rule.webhookUrl) {
      const result: AlertDispatchResult = await dispatch({
        webhookUrl: rule.webhookUrl,
        rule,
        message,
        payload: {
          projectId: params.projectId,
          event: params.event,
          snapshot: snapshot ?? null,
        },
      });
      webhookStatus = result.status;
      webhookError = result.error;
    }

    const firedAt = now.toISOString();
    await params.historyStore.append({
      id: crypto.randomUUID(),
      ruleId: rule.id,
      projectId: params.projectId,
      streamId: rule.streamId,
      triggerType: trigger,
      message,
      payload: { event: params.event, snapshot: snapshot ?? null },
      firedAt,
      webhookStatus,
      webhookError,
    });
    await params.ruleStore.markFired(rule.id, firedAt);
    publishDashboardEvent({
      type: "alert.fired",
      projectId: params.projectId,
      ruleId: rule.id,
      streamId: rule.streamId,
    });
  }
}

export function compareThreshold(
  value: number,
  operator: AlertOperator,
  threshold: number,
): boolean {
  switch (operator) {
    case "gt":
      return value > threshold;
    case "gte":
      return value >= threshold;
    case "lt":
      return value < threshold;
    case "lte":
      return value <= threshold;
    case "eq":
      return Math.abs(value - threshold) < 1e-9;
    default:
      return false;
  }
}

function isCoolingDown(rule: AlertRule, now: Date): boolean {
  if (!rule.lastFiredAt) return false;
  const last = Date.parse(rule.lastFiredAt);
  if (!Number.isFinite(last)) return false;
  const cooldownMs = Math.max(rule.windowMinutes, 1) * 60_000;
  return now.getTime() - last < cooldownMs;
}

function shouldFireRule(
  rule: AlertRule,
  event: AlertEvalEvent,
  snapshot: AlertWindowSnapshot | undefined,
): boolean {
  const trigger = rule.triggerType ?? "metric.threshold";

  switch (trigger) {
    case "eval.score.below":
      if (event.kind === "monitor.eval.completed") {
        return event.score < (rule.scoreThreshold ?? 0.5);
      }
      if (event.kind === "eval.run.completed") {
        if (typeof event.score === "number") {
          return event.score < (rule.scoreThreshold ?? 0.5);
        }
        return event.status === "failed";
      }
      return false;
    case "error.rate.above":
      if (event.kind !== "trace.completed") return false;
      if (!snapshot || snapshot.sampleCount === 0) return false;
      return snapshot.errorRate > errorRateThreshold(rule);
    case "metric.threshold":
      if (event.kind !== "trace.completed") return false;
      if (!snapshot || snapshot.sampleCount === 0) return false;
      return conditionsMatch(rule.conditions, snapshot);
    case "red_team.fail":
      return event.kind === "red_team.fail";
    default:
      return false;
  }
}

function errorRateThreshold(rule: AlertRule): number {
  if (typeof rule.scoreThreshold === "number") return rule.scoreThreshold;
  return rule.conditions[0]?.threshold ?? 0;
}

function conditionsMatch(
  conditions: AlertCondition[],
  snapshot: AlertWindowSnapshot,
): boolean {
  if (conditions.length === 0) return false;
  return conditions.every((condition) => {
    if (!isCoreAlertMetric(condition.metric)) return false;
    const value = readSnapshotMetric(
      snapshot,
      condition.metric,
      condition.aggregation,
    );
    return compareThreshold(value, condition.operator, condition.threshold);
  });
}

function buildAlertMessage(
  rule: AlertRule,
  event: AlertEvalEvent,
  snapshot: AlertWindowSnapshot | undefined,
): string {
  const trigger = (rule.triggerType ?? "metric.threshold") as AlertTriggerType;
  if (trigger === "eval.score.below" && event.kind === "monitor.eval.completed") {
    return `Alert "${rule.name}": monitor eval score ${event.score.toFixed(2)} below threshold ${rule.scoreThreshold ?? 0.5}`;
  }
  if (trigger === "error.rate.above" && snapshot) {
    return `Alert "${rule.name}": error rate ${(snapshot.errorRate * 100).toFixed(1)}% over ${rule.windowMinutes}m`;
  }
  if (trigger === "metric.threshold" && snapshot) {
    const details = rule.conditions
      .map((condition) => {
        if (!isCoreAlertMetric(condition.metric)) return "";
        const value = readSnapshotMetric(
          snapshot,
          condition.metric,
          condition.aggregation,
        );
        return `${condition.metric} ${condition.aggregation}=${formatMetric(value)}`;
      })
      .filter(Boolean)
      .join(", ");
    return `Alert "${rule.name}": ${details} over ${rule.windowMinutes}m (${snapshot.sampleCount} traces)`;
  }
  if (trigger === "red_team.fail" && event.kind === "red_team.fail") {
    return `Alert "${rule.name}": red team run ${event.runId} failed scenario ${event.scenarioId}`;
  }
  return `Alert "${rule.name}" fired (${trigger})`;
}

function formatMetric(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(2);
}
