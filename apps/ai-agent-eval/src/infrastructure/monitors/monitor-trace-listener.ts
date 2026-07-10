import { subscribeDashboardEvents } from "../events/dashboard-event-bus";
import { apiKeyIdForSecret } from "../queue/api-key-reference";
import { enqueueJob } from "../queue/queue.client";
import { JOB_NAMES } from "../queue/queue.types";
import type { MonitorStore } from "../persistence/monitor.store";
import type { AlertRuleStore } from "../persistence/alert-rule.store";
import type { AlertHistoryStore } from "../persistence/alert-history.store";
import { evaluateAlertRulesForEvent } from "../../application/alerts/alert-evaluator";

let registered = false;
let monitorStoreRef: MonitorStore | null = null;
let defaultApiKeyRef = "local-dev";

export function registerMonitorTraceListener(params: {
  monitorStore: MonitorStore;
  ruleStore: AlertRuleStore;
  historyStore: AlertHistoryStore;
  defaultApiKey?: string;
}): void {
  monitorStoreRef = params.monitorStore;
  defaultApiKeyRef =
    params.defaultApiKey ?? process.env["DASHBOARD_API_KEY"] ?? "local-dev";

  if (registered) return;
  registered = true;

  subscribeDashboardEvents({
    listener: (event) => {
      if (event.type === "trace.completed" && event.status === "failed") {
        void evaluateAlertRulesForEvent({
          projectId: event.projectId,
          event: {
            kind: "trace.completed",
            status: event.status,
            traceId: event.traceId,
          },
          ruleStore: params.ruleStore,
          historyStore: params.historyStore,
        });
      }

      if (event.type === "monitor.eval.completed") {
        void evaluateAlertRulesForEvent({
          projectId: event.projectId,
          event: {
            kind: "monitor.eval.completed",
            score: event.score,
            passed: event.passed,
            monitorId: event.monitorId,
            traceId: event.traceId,
          },
          ruleStore: params.ruleStore,
          historyStore: params.historyStore,
        });
      }
    },
  });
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
