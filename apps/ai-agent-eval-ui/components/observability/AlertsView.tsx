"use client";

import { useEffect, useState } from "react";
import {
  ChevronDown,
  CircleAlert,
  Mail,
  MessageSquare,
  Plus,
  Save,
  Trash2,
  Webhook,
} from "lucide-react";

import {
  createAlertRule,
  deleteAlertRule,
  fetchAlertConfiguration,
  fetchAlertHistory,
  testAlertRule,
  updateAlertRule,
  type AlertCondition,
  type AlertHistoryEntry,
  type AlertMetricOption,
  type AlertRule,
  type AlertTriggerType,
  type SaveAlertRuleInput,
} from "@/lib/api/alerts";
import { subscribeDashboardStream } from "@/lib/api/dashboard-events";
import { useProgressJobs } from "@/components/progress/ProgressJobsProvider";
import { cn } from "@/lib/utils";

const WINDOWS = [
  { value: 15, label: "15 minutes" },
  { value: 30, label: "30 minutes" },
  { value: 60, label: "1 hour" },
  { value: 360, label: "6 hours" },
  { value: 1440, label: "24 hours" },
] as const;

const TRIGGERS: { value: AlertTriggerType; label: string }[] = [
  { value: "metric.threshold", label: "Metric threshold" },
  { value: "eval.score.below", label: "Monitor score below" },
  { value: "error.rate.above", label: "Error rate above" },
];

const OPERATORS = [
  { value: "gt", label: ">" },
  { value: "gte", label: ">=" },
  { value: "lt", label: "<" },
  { value: "lte", label: "<=" },
  { value: "eq", label: "=" },
] as const;

function newCondition(metric?: AlertMetricOption): AlertCondition {
  return {
    id: crypto.randomUUID(),
    metric: metric?.id ?? "",
    level: metric?.level ?? "trace",
    aggregation: "average",
    operator: "gt",
    threshold: 0,
  };
}

function emptyDraft(
  projectId: string,
  streamId: string,
  metric?: AlertMetricOption,
): SaveAlertRuleInput {
  return {
    projectId,
    streamId,
    name: "New metric alert",
    severity: "warning",
    windowMinutes: 15,
    enabled: true,
    triggerType: "metric.threshold",
    webhookUrl: "",
    scoreThreshold: 0.5,
    conditions: [newCondition(metric)],
  };
}

function Select({
  value,
  onChange,
  children,
  className,
}: {
  value: string | number;
  onChange: (value: string) => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full appearance-none rounded-md border border-gray-200 bg-white px-3 pr-9 text-sm text-gray-900 outline-none focus:border-gray-400"
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-gray-400" />
    </div>
  );
}

function ChannelPlaceholder({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof Mail;
  title: string;
  description: string;
}) {
  return (
    <article className="border-b border-gray-200 last:border-b-0">
      <div className="flex items-center justify-between gap-4 px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <Icon className="h-4 w-4 shrink-0 text-gray-500" />
          <div>
            <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
            <p className="mt-0.5 text-xs text-gray-500">{description}</p>
          </div>
        </div>
        <span className="rounded-md border border-gray-200 bg-gray-100 px-2 py-1 text-xs font-medium text-gray-500">
          Inactive
        </span>
      </div>
    </article>
  );
}

export function AlertsView({
  projectId,
  streamId,
}: {
  projectId: string;
  streamId: string;
}) {
  const { failOperation, finishOperation, startOperation } =
    useProgressJobs();
  const [metrics, setMetrics] = useState<AlertMetricOption[]>([]);
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [history, setHistory] = useState<AlertHistoryEntry[]>([]);
  const [historyStatus, setHistoryStatus] = useState<"all" | "sent" | "failed" | "skipped">("all");
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(null);
  const [draft, setDraft] = useState<SaveAlertRuleInput>(() =>
    emptyDraft(projectId, streamId),
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let subscribed = true;
    const operationId = startOperation({
      title: "Loading alert rules",
      label: "Alert rules",
    });
    setLoading(true);
    Promise.all([
      fetchAlertConfiguration(projectId, streamId),
      fetchAlertHistory(projectId, { streamId, limit: 50 }),
    ])
      .then(([data, entries]) => {
        if (!subscribed) {
          finishOperation(operationId);
          return;
        }
        setMetrics(data.metrics);
        setRules(data.rules);
        setHistory(entries);
        const first = data.rules[0];
        if (first) {
          setSelectedRuleId(first.id);
          setDraft(first);
        } else {
          setDraft(emptyDraft(projectId, streamId, data.metrics[0]));
        }
        finishOperation(operationId);
      })
      .catch((error) => {
        if (!subscribed) {
          finishOperation(operationId);
          return;
        }
        if (subscribed) {
          setMessage(
            error instanceof Error ? error.message : "Failed to load alerts.",
          );
          failOperation(operationId, "Alert rules could not be loaded.");
        }
      })
      .finally(() => {
        if (subscribed) setLoading(false);
      });
    return () => {
      subscribed = false;
    };
  }, [
    failOperation,
    finishOperation,
    projectId,
    startOperation,
    streamId,
  ]);

  useEffect(() => {
    return subscribeDashboardStream({
      projectId,
      onEvent: (event) => {
        if (event.type !== "alert.fired") return;
        void fetchAlertHistory(projectId, { streamId, limit: 50 }).then(
          setHistory,
        );
      },
    });
  }, [projectId, streamId]);

  function editRule(rule: AlertRule) {
    setSelectedRuleId(rule.id);
    setDraft(rule);
    setMessage(null);
  }

  function startNewRule() {
    setSelectedRuleId(null);
    setDraft(emptyDraft(projectId, streamId, metrics[0]));
    setMessage(null);
  }

  function updateCondition(
    id: string,
    update: Partial<AlertCondition>,
  ) {
    setDraft((current) => ({
      ...current,
      conditions: current.conditions.map((condition) =>
        condition.id === id ? { ...condition, ...update } : condition,
      ),
    }));
  }

  async function saveRule() {
    const trigger = draft.triggerType ?? "metric.threshold";
    if (!draft.name.trim()) {
      setMessage("Give the alert a name.");
      return;
    }
    if (
      trigger === "metric.threshold" &&
      draft.conditions.some((item) => !item.metric)
    ) {
      setMessage("Select a metric for every condition.");
      return;
    }
    setSaving(true);
    setMessage(null);
    const payload = {
      name: draft.name.trim(),
      severity: draft.severity,
      windowMinutes: draft.windowMinutes,
      enabled: draft.enabled,
      triggerType: trigger,
      webhookUrl: draft.webhookUrl?.trim() || undefined,
      scoreThreshold: draft.scoreThreshold,
      conditions: draft.conditions,
    };
    try {
      const saved = selectedRuleId
        ? await updateAlertRule(selectedRuleId, payload)
        : await createAlertRule({
            ...payload,
            projectId: draft.projectId,
            streamId: draft.streamId,
          });
      setRules((current) => [
        saved,
        ...current.filter((rule) => rule.id !== saved.id),
      ]);
      setSelectedRuleId(saved.id);
      setDraft(saved);
      setMessage("Alert rule saved.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Failed to save alert rule.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function removeRule() {
    if (!selectedRuleId) {
      startNewRule();
      return;
    }
    setSaving(true);
    try {
      await deleteAlertRule(selectedRuleId);
      const remaining = rules.filter((rule) => rule.id !== selectedRuleId);
      setRules(remaining);
      if (remaining[0]) editRule(remaining[0]);
      else startNewRule();
      setMessage("Alert rule deleted.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Failed to delete alert rule.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function sendTestWebhook() {
    if (!selectedRuleId) {
      setMessage("Save the rule before sending a test webhook.");
      return;
    }
    setSaving(true);
    try {
      const result = await testAlertRule(selectedRuleId);
      const entries = await fetchAlertHistory(projectId, {
        streamId,
        limit: 50,
      });
      setHistory(entries);
      setMessage(
        result.webhookStatus === "sent"
          ? "Test webhook sent."
          : `Test webhook ${result.webhookStatus}${result.webhookError ? `: ${result.webhookError}` : "."}`,
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Failed to send test webhook.",
      );
    } finally {
      setSaving(false);
    }
  }

  const visibleHistory = history.filter(
    (entry) => historyStatus === "all" || entry.webhookStatus === historyStatus,
  );
  const trigger = draft.triggerType ?? "metric.threshold";

  return (
    <div className="mx-auto w-full max-w-6xl pb-10">
      <header className="flex flex-col justify-between gap-4 py-2 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold text-gray-950">Alerts</h1>
          <p className="mt-1 text-sm text-gray-500">
            Rolling window on project traces. Cooldown matches the window.
            Webhook is optional — without one, fires still land in history.
          </p>
        </div>
        <button
          type="button"
          onClick={startNewRule}
          className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 hover:bg-gray-50"
        >
          <Plus className="h-4 w-4" />
          New alert
        </button>
      </header>

      {message && (
        <div className="mt-4 flex items-start gap-2 rounded-md border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          {message}
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="border-y border-gray-200">
          <div className="flex items-center justify-between border-b border-gray-200 px-3 py-3">
            <p className="text-xs font-semibold uppercase text-gray-500">
              Saved rules
            </p>
            <span className="text-xs text-gray-400">{rules.length}</span>
          </div>
          {loading ? (
            <div className="h-16" aria-busy="true" />
          ) : rules.length === 0 ? (
            <p className="px-3 py-5 text-sm leading-6 text-gray-500">
              No rules yet. Configure the first alert for this stream.
            </p>
          ) : (
            <div className="divide-y divide-gray-200">
              {rules.map((rule) => (
                <button
                  key={rule.id}
                  type="button"
                  onClick={() => editRule(rule)}
                  className={cn(
                    "w-full px-3 py-3 text-left hover:bg-gray-50",
                    selectedRuleId === rule.id && "bg-violet-50",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-medium text-gray-900">
                      {rule.name}
                    </p>
                    <span
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        rule.enabled ? "bg-emerald-500" : "bg-gray-300",
                      )}
                    />
                  </div>
                  <p className="mt-1 text-xs capitalize text-gray-500">
                    {rule.conditions.length} condition
                    {rule.conditions.length === 1 ? "" : "s"} · {rule.severity}
                  </p>
                </button>
              ))}
            </div>
          )}
        </aside>

        <main>
          <section className="border border-gray-200 bg-white">
            <header className="flex flex-col gap-4 border-b border-gray-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <label className="text-xs font-semibold uppercase text-gray-500">
                  Alert name
                </label>
                <input
                  value={draft.name}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                  className="mt-1 w-full border-0 p-0 text-lg font-semibold text-gray-950 outline-none"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      enabled: event.target.checked,
                    }))
                  }
                  className="h-4 w-4 accent-violet-600"
                />
                Enabled
              </label>
            </header>

            <div className="px-5 py-5">
              <label className="text-sm font-semibold text-gray-900">
                Trigger
              </label>
              <Select
                value={trigger}
                onChange={(value) =>
                  setDraft((current) => ({
                    ...current,
                    triggerType: value as AlertTriggerType,
                  }))
                }
                className="mt-2 max-w-sm"
              >
                {TRIGGERS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </Select>
              {trigger === "eval.score.below" ? (
                <label className="mt-4 block max-w-xs">
                  <span className="text-xs font-semibold uppercase text-gray-500">
                    Score threshold
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="1"
                    value={draft.scoreThreshold ?? 0.5}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        scoreThreshold: Number(event.target.value),
                      }))
                    }
                    className="mt-1 h-10 w-full rounded-md border border-gray-200 px-3 text-sm outline-none focus:border-gray-400"
                  />
                </label>
              ) : null}
              {trigger === "error.rate.above" ? (
                <label className="mt-4 block max-w-xs">
                  <span className="text-xs font-semibold uppercase text-gray-500">
                    Error rate threshold
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="1"
                    value={draft.scoreThreshold ?? 0}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        scoreThreshold: Number(event.target.value),
                      }))
                    }
                    className="mt-1 h-10 w-full rounded-md border border-gray-200 px-3 text-sm outline-none focus:border-gray-400"
                  />
                  <p className="mt-1 text-xs text-gray-500">
                    Fires when failed/total over the window is above this ratio.
                  </p>
                </label>
              ) : null}
              {trigger === "metric.threshold" ? (
                <>
              <p className="mt-5 text-sm font-semibold text-gray-900">Trigger if</p>
              <div className="mt-3 space-y-3">
                {draft.conditions.map((condition, index) => (
                  <div
                    key={condition.id}
                    className="grid gap-2 md:grid-cols-[minmax(220px,1fr)_140px_80px_120px_36px]"
                  >
                    <Select
                      value={`${condition.level}:${condition.metric}`}
                      onChange={(value) => {
                        const separator = value.indexOf(":");
                        updateCondition(condition.id, {
                          level: value.slice(0, separator) as AlertCondition["level"],
                          metric: value.slice(separator + 1),
                        });
                      }}
                    >
                      <option value="">Select metric</option>
                      {metrics.map((metric) => (
                        <option
                          key={`${metric.level}:${metric.id}`}
                          value={`${metric.level}:${metric.id}`}
                        >
                          {metric.name} · {metric.level}
                        </option>
                      ))}
                    </Select>
                    <Select
                      value={condition.aggregation}
                      onChange={(value) =>
                        updateCondition(condition.id, {
                          aggregation:
                            value as AlertCondition["aggregation"],
                        })
                      }
                    >
                      <option value="average">Average</option>
                      <option value="minimum">Minimum</option>
                      <option value="maximum">Maximum</option>
                      <option value="sum">Sum</option>
                      <option value="count">Count</option>
                    </Select>
                    <Select
                      value={condition.operator}
                      onChange={(value) =>
                        updateCondition(condition.id, {
                          operator: value as AlertCondition["operator"],
                        })
                      }
                    >
                      {OPERATORS.map((operator) => (
                        <option key={operator.value} value={operator.value}>
                          {operator.label}
                        </option>
                      ))}
                    </Select>
                    <input
                      type="number"
                      value={condition.threshold}
                      onChange={(event) =>
                        updateCondition(condition.id, {
                          threshold: Number(event.target.value),
                        })
                      }
                      className="h-10 rounded-md border border-gray-200 px-3 text-sm outline-none focus:border-gray-400"
                    />
                    <button
                      type="button"
                      aria-label={`Remove condition ${index + 1}`}
                      disabled={draft.conditions.length === 1}
                      onClick={() =>
                        setDraft((current) => ({
                          ...current,
                          conditions: current.conditions.filter(
                            (item) => item.id !== condition.id,
                          ),
                        }))
                      }
                      className="flex h-10 w-9 items-center justify-center rounded-md text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() =>
                  setDraft((current) => ({
                    ...current,
                    conditions: [...current.conditions, newCondition(metrics[0])],
                  }))
                }
                className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-violet-700 hover:text-violet-900"
              >
                <Plus className="h-4 w-4" />
                Add condition
              </button>
                </>
              ) : null}
            </div>

            <div className="grid gap-4 border-t border-gray-200 bg-gray-50/60 px-5 py-4 sm:grid-cols-2">
              <label>
                <span className="text-xs font-semibold uppercase text-gray-500">
                  In the last
                </span>
                <Select
                  value={draft.windowMinutes}
                  onChange={(value) =>
                    setDraft((current) => ({
                      ...current,
                      windowMinutes: Number(value),
                    }))
                  }
                  className="mt-1"
                >
                  {WINDOWS.map((window) => (
                    <option key={window.value} value={window.value}>
                      {window.label}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                <span className="text-xs font-semibold uppercase text-gray-500">
                  Severity
                </span>
                <Select
                  value={draft.severity}
                  onChange={(value) =>
                    setDraft((current) => ({
                      ...current,
                      severity: value as SaveAlertRuleInput["severity"],
                    }))
                  }
                  className="mt-1"
                >
                  <option value="info">Info</option>
                  <option value="warning">Warning</option>
                  <option value="critical">Critical</option>
                </Select>
              </label>
              <label className="sm:col-span-2">
                <span className="text-xs font-semibold uppercase text-gray-500">
                  Webhook URL
                </span>
                <input
                  type="url"
                  value={draft.webhookUrl ?? ""}
                  placeholder="https://hooks.slack.com/services/..."
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      webhookUrl: event.target.value,
                    }))
                  }
                  className="mt-1 h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm outline-none focus:border-gray-400"
                />
              </label>
            </div>

            <footer className="flex items-center justify-between border-t border-gray-200 px-5 py-4">
              <div className="text-xs text-gray-500">
                Custom project metrics are catalog-only — evaluation uses latency,
                tokens, error rate, and success rate.
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void removeRule()}
                  disabled={saving}
                  className="inline-flex h-9 items-center gap-2 rounded-md border border-gray-200 px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  {selectedRuleId ? "Delete" : "Clear"}
                </button>
                <button
                  type="button"
                  onClick={() => void sendTestWebhook()}
                  disabled={saving || !selectedRuleId}
                  className="inline-flex h-9 items-center gap-2 rounded-md border border-gray-200 px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                  <Webhook className="h-4 w-4" />
                  Test webhook
                </button>
                <button
                  type="button"
                  onClick={() => void saveRule()}
                  disabled={saving}
                  className="inline-flex h-9 items-center gap-2 rounded-md bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  {saving ? "Saving..." : "Save rule"}
                </button>
              </div>
            </footer>
          </section>

          <section className="mt-8">
            <div>
              <h2 className="text-lg font-semibold text-gray-950">
                Notification channels
              </h2>
              <p className="mt-1 text-sm text-gray-500">
                Webhook posts Slack-compatible JSON. Email and Slack apps are not wired.
              </p>
            </div>
            <div className="mt-4 border-y border-gray-200 bg-gray-50/50">
              <ChannelPlaceholder
                icon={Mail}
                title="Email"
                description="Recipient configuration will be enabled later."
              />
              <ChannelPlaceholder
                icon={MessageSquare}
                title="Slack"
                description="Use a Slack incoming-webhook URL in the field above."
              />
              <article className="border-b border-gray-200 last:border-b-0">
                <div className="flex items-center justify-between gap-4 px-5 py-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <Webhook className="h-4 w-4 shrink-0 text-gray-500" />
                    <div>
                      <h3 className="text-sm font-semibold text-gray-900">Webhook</h3>
                      <p className="mt-0.5 text-xs text-gray-500">
                        Public http(s) URL. Private and loopback hosts are rejected.
                      </p>
                    </div>
                  </div>
                  <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700">
                    Active
                  </span>
                </div>
              </article>
            </div>
          </section>

          <section className="mt-8">
            <div className="flex items-end justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-gray-950">History</h2>
                <p className="mt-1 text-sm text-gray-500">
                  Recent fires for this stream.
                </p>
              </div>
              <Select
                value={historyStatus}
                onChange={(value) =>
                  setHistoryStatus(value as typeof historyStatus)
                }
                className="w-40"
              >
                <option value="all">All statuses</option>
                <option value="sent">Sent</option>
                <option value="failed">Failed</option>
                <option value="skipped">Skipped</option>
              </Select>
            </div>
            <div className="mt-4 overflow-hidden border border-gray-200">
              {visibleHistory.length === 0 ? (
                <p className="px-4 py-6 text-sm text-gray-500">
                  No alert history yet.
                </p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase text-gray-500">
                    <tr>
                      <th className="px-4 py-2 font-semibold">Time</th>
                      <th className="px-4 py-2 font-semibold">Rule</th>
                      <th className="px-4 py-2 font-semibold">Message</th>
                      <th className="px-4 py-2 font-semibold">Webhook</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {visibleHistory.map((entry) => {
                      const ruleName =
                        rules.find((rule) => rule.id === entry.ruleId)?.name ??
                        entry.ruleId;
                      return (
                        <tr key={entry.id}>
                          <td className="whitespace-nowrap px-4 py-2 text-gray-600">
                            {new Date(entry.firedAt).toLocaleString()}
                          </td>
                          <td className="px-4 py-2 text-gray-900">{ruleName}</td>
                          <td className="px-4 py-2 text-gray-700">{entry.message}</td>
                          <td className="px-4 py-2 capitalize text-gray-700">
                            {entry.webhookStatus ?? "skipped"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
