import { describe, expect, it, vi } from "vitest";
import { evaluateAlertRulesForEvent } from "../alert-evaluator";
import { emptyWindowSnapshot, snapshotFromCounts } from "../alert-window-metrics";
import type { AlertRule } from "../../../domain/alert-rule";
import type { AlertRuleStore } from "../../../infrastructure/persistence/alert-rule.store";
import type { AlertHistoryStore } from "../../../infrastructure/persistence/alert-history.store";

function rule(overrides: Partial<AlertRule> = {}): AlertRule {
  return {
    id: "rule-1",
    projectId: "demo",
    streamId: "default",
    name: "latency",
    severity: "warning",
    windowMinutes: 15,
    enabled: true,
    triggerType: "metric.threshold",
    webhookUrl: "https://hooks.test/alert",
    conditions: [
      {
        id: "c1",
        metric: "latency_ms",
        level: "trace",
        aggregation: "average",
        operator: "gt",
        threshold: 100,
      },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function stores(rules: AlertRule[]) {
  const history: unknown[] = [];
  const ruleStore = {
    list: async () => rules,
    markFired: vi.fn(async (id: string, firedAt: string) => {
      const match = rules.find((item) => item.id === id);
      if (match) match.lastFiredAt = firedAt;
    }),
  } as unknown as AlertRuleStore;
  const historyStore = {
    append: async (entry: unknown) => {
      history.push(entry);
      return entry;
    },
  } as unknown as AlertHistoryStore;
  return { ruleStore, historyStore, history };
}

describe("evaluateAlertRulesForEvent", () => {
  it("fires metric.threshold when the windowed aggregate matches every condition", async () => {
    const current = rule();
    const { ruleStore, historyStore, history } = stores([current]);
    const dispatch = vi.fn(async () => ({ status: "sent" as const }));
    const snapshot = snapshotFromCounts({
      sampleCount: 4,
      latencyAvg: 250,
      latencyMin: 100,
      latencyMax: 400,
      latencySum: 1000,
      tokensAvg: 10,
      tokensMin: 10,
      tokensMax: 10,
      tokensSum: 40,
      failedCount: 0,
      completedCount: 4,
    });

    await evaluateAlertRulesForEvent({
      projectId: "demo",
      event: { kind: "trace.completed", status: "completed", traceId: "t1" },
      ruleStore,
      historyStore,
      windowQuery: { queryWindow: async () => snapshot },
      dispatch,
    });

    expect(dispatch).toHaveBeenCalledOnce();
    expect(history).toHaveLength(1);
    expect(ruleStore.markFired).toHaveBeenCalledOnce();
  });

  it("does not fire when sample count is zero", async () => {
    const { ruleStore, historyStore, history } = stores([rule()]);
    const dispatch = vi.fn(async () => ({ status: "sent" as const }));

    await evaluateAlertRulesForEvent({
      projectId: "demo",
      event: { kind: "trace.completed", status: "completed", traceId: "t1" },
      ruleStore,
      historyStore,
      windowQuery: { queryWindow: async () => emptyWindowSnapshot() },
      dispatch,
    });

    expect(dispatch).not.toHaveBeenCalled();
    expect(history).toHaveLength(0);
  });

  it("skips a second fire inside the cooldown window", async () => {
    const current = rule({ lastFiredAt: new Date().toISOString() });
    const { ruleStore, historyStore, history } = stores([current]);
    const dispatch = vi.fn(async () => ({ status: "sent" as const }));
    const snapshot = snapshotFromCounts({
      sampleCount: 2,
      latencyAvg: 500,
      latencyMin: 500,
      latencyMax: 500,
      latencySum: 1000,
      tokensAvg: 1,
      tokensMin: 1,
      tokensMax: 1,
      tokensSum: 2,
      failedCount: 0,
      completedCount: 2,
    });

    await evaluateAlertRulesForEvent({
      projectId: "demo",
      event: { kind: "trace.completed", status: "completed", traceId: "t2" },
      ruleStore,
      historyStore,
      windowQuery: { queryWindow: async () => snapshot },
      dispatch,
    });

    expect(dispatch).not.toHaveBeenCalled();
    expect(history).toHaveLength(0);
  });

  it("fires error.rate.above from failed/total, not a single failure", async () => {
    const current = rule({
      triggerType: "error.rate.above",
      scoreThreshold: 0.5,
      conditions: [
        {
          id: "c1",
          metric: "error_rate",
          level: "trace",
          aggregation: "average",
          operator: "gt",
          threshold: 0.5,
        },
      ],
    });
    const { ruleStore, historyStore, history } = stores([current]);
    const dispatch = vi.fn(async () => ({ status: "sent" as const }));

    await evaluateAlertRulesForEvent({
      projectId: "demo",
      event: { kind: "trace.completed", status: "failed", traceId: "t-fail" },
      ruleStore,
      historyStore,
      windowQuery: {
        queryWindow: async () =>
          snapshotFromCounts({
            sampleCount: 4,
            latencyAvg: 10,
            latencyMin: 10,
            latencyMax: 10,
            latencySum: 40,
            tokensAvg: 1,
            tokensMin: 1,
            tokensMax: 1,
            tokensSum: 4,
            failedCount: 1,
            completedCount: 3,
          }),
      },
      dispatch,
    });

    expect(dispatch).not.toHaveBeenCalled();
    expect(history).toHaveLength(0);

    await evaluateAlertRulesForEvent({
      projectId: "demo",
      event: { kind: "trace.completed", status: "failed", traceId: "t-fail-2" },
      ruleStore,
      historyStore,
      windowQuery: {
        queryWindow: async () =>
          snapshotFromCounts({
            sampleCount: 4,
            latencyAvg: 10,
            latencyMin: 10,
            latencyMax: 10,
            latencySum: 40,
            tokensAvg: 1,
            tokensMin: 1,
            tokensMax: 1,
            tokensSum: 4,
            failedCount: 3,
            completedCount: 1,
          }),
      },
      dispatch,
    });

    expect(dispatch).toHaveBeenCalledOnce();
    expect(history).toHaveLength(1);
  });

  it("records skipped webhook status when the rule has no URL", async () => {
    const current = rule({ webhookUrl: undefined });
    const { ruleStore, historyStore, history } = stores([current]);
    const dispatch = vi.fn(async () => ({ status: "sent" as const }));
    const snapshot = snapshotFromCounts({
      sampleCount: 1,
      latencyAvg: 200,
      latencyMin: 200,
      latencyMax: 200,
      latencySum: 200,
      tokensAvg: 1,
      tokensMin: 1,
      tokensMax: 1,
      tokensSum: 1,
      failedCount: 0,
      completedCount: 1,
    });

    await evaluateAlertRulesForEvent({
      projectId: "demo",
      event: { kind: "trace.completed", status: "completed", traceId: "t1" },
      ruleStore,
      historyStore,
      windowQuery: { queryWindow: async () => snapshot },
      dispatch,
    });

    expect(dispatch).not.toHaveBeenCalled();
    expect(history[0]).toMatchObject({ webhookStatus: "skipped" });
  });
});
