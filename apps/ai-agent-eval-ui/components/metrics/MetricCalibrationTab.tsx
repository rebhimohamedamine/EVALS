"use client";

import { useEffect, useState } from "react";
import { Download, Loader2, Sparkles, Upload } from "lucide-react";
import {
  activateAdaptiveMetricVersion,
  exportAdaptiveMetric,
  fetchAdaptiveMetricByName,
  importAdaptiveMetric,
  recalculateAdaptiveMetric,
  retuneAdaptiveMetric,
} from "@/lib/api/adaptive-metrics";
import {
  fetchMetricCalibrationDetail,
  type MetricCalibrationDetail,
} from "@/lib/api/metric-calibration";
import { formatAgreementRate } from "./metric-calibration-utils";

type MetricCalibrationTabProps = {
  metricName: string;
  projectId: string;
};

export function MetricCalibrationTab({ metricName, projectId }: MetricCalibrationTabProps) {
  const [detail, setDetail] = useState<MetricCalibrationDetail | null>(null);
  const [metricId, setMetricId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [calibration, adaptive] = await Promise.all([
        fetchMetricCalibrationDetail({ projectId, metricName }),
        fetchAdaptiveMetricByName({ projectId, metricName }),
      ]);
      setDetail(calibration);
      setMetricId(adaptive.metric.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load calibration data");
      setDetail(null);
      setMetricId(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, [projectId, metricName]);

  async function runAction(action: string, fn: () => Promise<void>) {
    setBusyAction(action);
    setError(null);
    setMessage(null);
    try {
      await fn();
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyAction(null);
    }
  }

  if (loading) {
    return <p className="py-8 text-center text-[13px] text-gray-500">Loading calibration…</p>;
  }

  if (!detail) {
    return (
      <p className="py-8 text-center text-[13px] text-red-600">
        {error ?? "Calibration data unavailable."}
      </p>
    );
  }

  const draftVersion = detail.versions.find((version) => version.status === "draft");

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Human agreement" value={formatAgreementRate(detail.agreementRate)} />
        <StatCard label="Feedback rows" value={String(detail.feedbackTotal)} />
        <StatCard
          label="Active version"
          value={detail.activeVersion ? `v${detail.activeVersion.version}` : "—"}
        />
        <StatCard label="Draft versions" value={String(detail.draftCount)} />
      </div>

      <div className="flex flex-wrap gap-2">
        <ActionButton
          label="Improve metric"
          icon={Sparkles}
          disabled={!detail.readyForRetune || busyAction !== null}
          loading={busyAction === "retune"}
          onClick={() =>
            void runAction("retune", async () => {
              const result = await retuneAdaptiveMetric({ projectId, metricName });
              setMessage(
                result.version
                  ? `Draft v${result.version.version} created.`
                  : "Retune queued.",
              );
            })
          }
        />
        <ActionButton
          label="Recalculate feedback"
          icon={Sparkles}
          disabled={detail.feedbackTotal === 0 || busyAction !== null}
          loading={busyAction === "recalculate"}
          onClick={() =>
            void runAction("recalculate", async () => {
              await recalculateAdaptiveMetric({ projectId, metricName });
              setMessage("Feedback rows rescored with the active prompt.");
            })
          }
        />
        {draftVersion && metricId ? (
          <ActionButton
            label={`Activate v${draftVersion.version}`}
            icon={Sparkles}
            disabled={busyAction !== null}
            loading={busyAction === "activate"}
            onClick={() =>
              void runAction("activate", async () => {
                await activateAdaptiveMetricVersion({
                  metricId,
                  versionId: draftVersion.id,
                  projectId,
                  recalculate: true,
                });
                setMessage(`Version v${draftVersion.version} activated.`);
              })
            }
          />
        ) : null}
        <ActionButton
          label="Export"
          icon={Download}
          disabled={busyAction !== null}
          loading={busyAction === "export"}
          onClick={() =>
            void runAction("export", async () => {
              const payload = await exportAdaptiveMetric({ projectId, metricName });
              const blob = new Blob([JSON.stringify(payload, null, 2)], {
                type: "application/json",
              });
              const url = URL.createObjectURL(blob);
              const anchor = document.createElement("a");
              anchor.href = url;
              anchor.download = `${metricName}-adaptive-metric.json`;
              anchor.click();
              URL.revokeObjectURL(url);
              setMessage("Export downloaded.");
            })
          }
        />
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">
          {busyAction === "import" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Upload className="h-3.5 w-3.5" />
          )}
          Import
          <input
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              void runAction("import", async () => {
                const text = await file.text();
                const payload = JSON.parse(text) as Awaited<
                  ReturnType<typeof exportAdaptiveMetric>
                >;
                await importAdaptiveMetric({ projectId, export: payload });
                setMessage("Import completed as draft versions.");
              });
            }}
          />
        </label>
      </div>

      {detail.readyForRetune ? (
        <p className="text-[13px] text-violet-700">
          Enough mixed feedback collected — you can propose an improved judge prompt.
        </p>
      ) : null}
      {message ? <p className="text-[13px] text-emerald-700">{message}</p> : null}
      {error ? <p className="text-[13px] text-red-600">{error}</p> : null}

      <section>
        <h3 className="text-[13px] font-semibold text-gray-900">Agreement by version</h3>
        {detail.versionStats.length === 0 ? (
          <p className="mt-2 text-[13px] text-gray-500">No version-linked feedback yet.</p>
        ) : (
          <div className="mt-3 divide-y divide-gray-200 rounded-xl border border-gray-200">
            {detail.versionStats.map((row) => (
              <div
                key={row.versionId ?? "unversioned"}
                className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]"
              >
                <span className="font-medium text-gray-900">
                  {row.version ? `v${row.version}` : "Unversioned"}
                </span>
                {row.status ? (
                  <span className="rounded-md bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600">
                    {row.status}
                  </span>
                ) : null}
                <span className="text-gray-600">
                  {formatAgreementRate(row.agreementRate)} agree ({row.agree}/
                  {row.agree + row.disagree})
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h3 className="text-[13px] font-semibold text-gray-900">Top disagreement themes</h3>
        {detail.topDisagreements.length === 0 ? (
          <p className="mt-2 text-[13px] text-gray-500">No disagreement notes yet.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {detail.topDisagreements.map((row) => (
              <li
                key={row.id}
                className="rounded-lg border border-gray-200 px-3 py-2 text-[13px] text-gray-700"
              >
                {row.qualitativeFeedback}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-gray-200 px-4 py-3">
      <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-gray-900">{value}</p>
    </div>
  );
}

function ActionButton({
  label,
  icon: Icon,
  disabled,
  loading,
  onClick,
}: {
  label: string;
  icon: typeof Sparkles;
  disabled?: boolean;
  loading?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60"
      onClick={onClick}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
      {label}
    </button>
  );
}
