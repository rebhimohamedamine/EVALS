import type { AlertRule, AlertTriggerType } from "../../domain/alert-rule";
import type { AlertRuleStore } from "../../infrastructure/persistence/alert-rule.store";
import type { AlertHistoryStore } from "../../infrastructure/persistence/alert-history.store";
import { dispatchAlertWebhook } from "./alert-dispatcher";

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
}): Promise<void> {
  const rules = await params.ruleStore.list(params.projectId, params.streamId);
  const enabled = rules.filter((rule) => rule.enabled);

  for (const rule of enabled) {
    const fired = shouldFireRule(rule, params.event);
    if (!fired) continue;

    const message = buildAlertMessage(rule, params.event);
    const webhookStatus = rule.webhookUrl
      ? await dispatchAlertWebhook({
          webhookUrl: rule.webhookUrl,
          rule,
          message,
          payload: {
            projectId: params.projectId,
            event: params.event,
          },
        })
      : "skipped";

    await params.historyStore.append({
      id: crypto.randomUUID(),
      ruleId: rule.id,
      projectId: params.projectId,
      streamId: rule.streamId,
      triggerType: rule.triggerType,
      message,
      payload: { event: params.event },
      firedAt: new Date().toISOString(),
      webhookStatus,
    });
  }
}

function shouldFireRule(rule: AlertRule, event: AlertEvalEvent): boolean {
  const trigger = rule.triggerType ?? "metric.threshold";

  switch (trigger) {
    case "eval.score.below":
      if (event.kind !== "monitor.eval.completed" && event.kind !== "eval.run.completed") {
        return false;
      }
      if (event.kind === "monitor.eval.completed") {
        return event.score < (rule.scoreThreshold ?? 0.5);
      }
      if (typeof event.score === "number") {
        return event.score < (rule.scoreThreshold ?? 0.5);
      }
      return event.status === "failed";
    case "error.rate.above":
      if (event.kind !== "trace.completed") return false;
      return event.status === "failed";
    case "red_team.fail":
      return event.kind === "red_team.fail";
    case "metric.threshold":
    default:
      return false;
  }
}

function buildAlertMessage(rule: AlertRule, event: AlertEvalEvent): string {
  const trigger = (rule.triggerType ?? "metric.threshold") as AlertTriggerType;
  if (trigger === "eval.score.below" && event.kind === "monitor.eval.completed") {
    return `Alert "${rule.name}": monitor eval score ${event.score.toFixed(2)} below threshold ${rule.scoreThreshold ?? 0.5}`;
  }
  if (trigger === "error.rate.above" && event.kind === "trace.completed") {
    return `Alert "${rule.name}": trace ${event.traceId} failed`;
  }
  if (trigger === "red_team.fail" && event.kind === "red_team.fail") {
    return `Alert "${rule.name}": red team run ${event.runId} failed scenario ${event.scenarioId}`;
  }
  return `Alert "${rule.name}" fired (${trigger})`;
}
