import { subscribeDashboardEvents } from "../events/dashboard-event-bus";
import { apiKeyIdForSecret } from "../queue/api-key-reference";
import { enqueueJob } from "../queue/queue.client";
import { JOB_NAMES } from "../queue/queue.types";
import type { MonitorStore } from "../persistence/monitor.store";
import type { AlertRuleStore } from "../persistence/alert-rule.store";
import type { AlertHistoryStore } from "../persistence/alert-history.store";
import { evaluateAlertRulesForEvent } from "../../application/alerts/alert-evaluator";
import type { AlertWindowMetricsQuery } from "../../application/alerts/alert-window-metrics";
import { getLogger } from "../../lib/logger";

let registered = false;
let monitorStoreRef: MonitorStore | null = null;
let ruleStoreRef: AlertRuleStore | null = null;
let historyStoreRef: AlertHistoryStore | null = null;
let windowQueryRef: AlertWindowMetricsQuery | null = null;
let pendingEvaluation: Promise<void> = Promise.resolve();

export function registerMonitorTraceListener(params: {
  monitorStore: MonitorStore;
  ruleStore: AlertRuleStore;
  historyStore: AlertHistoryStore;
  windowQuery: AlertWindowMetricsQuery;
}): void {
  monitorStoreRef = params.monitorStore;
  ruleStoreRef = params.ruleStore;
  historyStoreRef = params.historyStore;
  windowQueryRef = params.windowQuery;

  if (registered) return;
  registered = true;

  subscribeDashboardEvents({
    listener: (event) => {
      if (event.type === "trace.completed") {
        pendingEvaluation = pendingEvaluation.then(() =>
          runAlertEvaluation({
            projectId: event.projectId,
            event: {
              kind: "trace.completed",
              status: event.status,
              traceId: event.traceId,
            },
          }),
        );
      }

      if (event.type === "monitor.eval.completed") {
        pendingEvaluation = pendingEvaluation.then(() =>
          runAlertEvaluation({
            projectId: event.projectId,
            event: {
              kind: "monitor.eval.completed",
              score: event.score,
              passed: event.passed,
              monitorId: event.monitorId,
              traceId: event.traceId,
            },
          }),
        );
      }
    },
  });
}

export function waitForPendingAlertEvaluations(): Promise<void> {
  return pendingEvaluation;
}

async function runAlertEvaluation(params: {
  projectId: string;
  event: Parameters<typeof evaluateAlertRulesForEvent>[0]["event"];
}): Promise<void> {
  if (!ruleStoreRef || !historyStoreRef || !windowQueryRef) return;
  try {
    await evaluateAlertRulesForEvent({
      projectId: params.projectId,
      event: params.event,
      ruleStore: ruleStoreRef,
      historyStore: historyStoreRef,
      windowQuery: windowQueryRef,
    });
  } catch (error) {
    const logger = await getLogger();
    logger.error({ err: error, projectId: params.projectId }, "alert evaluation failed");
  }
}

export async function scheduleMonitorEvalsForCompletedTrace(params: {
  projectId: string;
  traceId: string;
  apiKey: string;
}): Promise<void> {
  if (!monitorStoreRef) return;
  await enqueueMonitorsForTrace({
    monitorStore: monitorStoreRef,
    projectId: params.projectId,
    traceId: params.traceId,
    apiKey: params.apiKey,
  });
}

async function enqueueMonitorsForTrace(params: {
  monitorStore: MonitorStore;
  projectId: string;
  traceId: string;
  apiKey: string;
}): Promise<void> {
  const monitors = await params.monitorStore.listEnabledForProject(
    params.projectId,
  );

  for (const monitor of monitors) {
    if (Math.random() > monitor.sampleRate) continue;
    await enqueueJob({
      name: JOB_NAMES.MONITOR_EVAL,
      payload: {
        monitorId: monitor.id,
        traceId: params.traceId,
        apiKeyId: apiKeyIdForSecret(params.apiKey),
      },
    });
  }
}
