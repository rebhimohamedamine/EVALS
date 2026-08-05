"use client";

import { useState } from "react";
import { AlertTriangle, ArrowRight, Loader2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { compareVersions } from "@/lib/api/evaluation";
import type { VisibleBenchmarkSeries } from "../BenchmarkRunsView";
import type {
  PairedComparisonStats,
  VersionComparisonResult,
} from "@/types/version-comparison";
import { formatDate, formatLatency, formatPercent } from "./format";

const CASE_DIFF_PAGE_SIZE = 100;

function StatusBadge({ status }: { status: "improved" | "regressed" | "unchanged" }) {
  const classes =
    status === "improved"
      ? "bg-success-soft text-success"
      : status === "regressed"
        ? "bg-error-soft text-error"
        : "bg-border/50 text-text-secondary";
  return <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", classes)}>{status}</span>;
}

function DeltaPill({ value, suffix = "" }: { value: number | null; suffix?: string }) {
  if (value === null) return <span className="text-text-tertiary">—</span>;
  const positive = value >= 0;
  return (
    <span className={cn("font-semibold", positive ? "text-success" : "text-error")}>
      {positive ? "+" : ""}
      {value.toFixed(suffix ? 1 : 2)}
      {suffix}
    </span>
  );
}

function SignificanceBanner({ stats }: { stats: PairedComparisonStats }) {
  const ci = stats.bootstrapCI;
  const tone =
    stats.direction === "improved"
      ? "border-success/30 bg-success-soft text-success"
      : stats.direction === "regressed"
        ? "border-error/30 bg-error-soft text-error"
        : "border-border bg-background text-text-secondary";
  const headline =
    stats.nPaired === 0
      ? "No paired cases to test"
      : stats.direction === "improved"
        ? "Significant improvement"
        : stats.direction === "regressed"
          ? "Significant regression"
          : "Not statistically significant";
  const missing = stats.nMissingA + stats.nMissingB;
  return (
    <div className={cn("rounded-card border p-3 text-sm", tone)}>
      <p className="font-medium">{headline}</p>
      <p className="mt-1 text-xs">
        {stats.nPaired} paired case{stats.nPaired === 1 ? "" : "s"}
        {missing > 0 ? ` · ${missing} unpaired (excluded)` : ""}
        {ci
          ? ` · mean Δ ${ci.mean.toFixed(3)}, 95% CI [${ci.lo.toFixed(3)}, ${ci.hi.toFixed(3)}]`
          : ""}
        {stats.winRate !== null
          ? ` · win ${formatPercent(stats.winRate)} / loss ${formatPercent(stats.lossRate ?? 0)}`
          : ""}
      </p>
    </div>
  );
}

export function CompareRunsPanel({
  series,
  onClose,
}: {
  series: VisibleBenchmarkSeries;
  onClose: () => void;
}) {
  const versions = series.visibleVersions;
  const [runIdA, setRunIdA] = useState(versions[1]?.runId ?? versions[0]?.runId ?? "");
  const [runIdB, setRunIdB] = useState(versions[0]?.runId ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VersionComparisonResult | null>(null);
  const [caseLimit, setCaseLimit] = useState(CASE_DIFF_PAGE_SIZE);

  async function handleCompare() {
    if (!runIdA || !runIdB) return;
    setLoading(true);
    setError(null);
    setCaseLimit(CASE_DIFF_PAGE_SIZE);
    try {
      const data = await compareVersions({ runIdA, runIdB });
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "Comparison failed.");
    } finally {
      setLoading(false);
    }
  }

  function versionLabel(version: (typeof versions)[number]) {
    return `v${version.version} · ${formatDate(version.createdAt)}${
      version.isComplete ? "  ★" : ` (${version.status})`
    }`;
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/20" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-2xl flex-col bg-surface shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div>
            <h3 className="font-heading text-base font-semibold text-text-primary">Compare runs</h3>
            <p className="mt-0.5 text-sm text-text-secondary">Pick two versions of this benchmark to diff.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-control p-2 hover:bg-accent-soft">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          <div className="flex items-center gap-3">
            <select
              value={runIdA}
              onChange={(event) => setRunIdA(event.target.value)}
              className="h-9 flex-1 rounded-control border border-border bg-surface px-2 text-sm"
            >
              {versions.map((version) => (
                <option key={version.runId} value={version.runId}>
                  {versionLabel(version)}
                </option>
              ))}
            </select>
            <ArrowRight className="h-4 w-4 shrink-0 text-text-tertiary" />
            <select
              value={runIdB}
              onChange={(event) => setRunIdB(event.target.value)}
              className="h-9 flex-1 rounded-control border border-border bg-surface px-2 text-sm"
            >
              {versions.map((version) => (
                <option key={version.runId} value={version.runId}>
                  {versionLabel(version)}
                </option>
              ))}
            </select>
          </div>
          <Button
            className="mt-3 w-full"
            disabled={!runIdA || !runIdB || runIdA === runIdB || loading}
            onClick={() => void handleCompare()}
          >
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Compare
          </Button>
          {runIdA === runIdB ? (
            <p className="mt-2 text-xs text-warn">Pick two different versions to compare.</p>
          ) : null}

          {error ? (
            <div className="mt-5 rounded-card border border-error/30 bg-error-soft p-3 text-sm text-error">{error}</div>
          ) : null}

          {result ? (
            <div className="mt-6 space-y-5">
              {!result.diagnostics.valid ? (
                <div className="flex items-start gap-2 rounded-card border border-warn/30 bg-warn-soft p-3 text-sm text-warn">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-medium">This comparison has caveats</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                      {result.diagnostics.reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-card border border-border p-3">
                  <p className="text-xs text-text-secondary">Success rate A → B</p>
                  <p className="mt-1 text-sm font-semibold text-text-primary">
                    {formatPercent(result.summary.successRateA)} → {formatPercent(result.summary.successRateB)}
                  </p>
                </div>
                <div className="rounded-card border border-border p-3">
                  <p className="text-xs text-text-secondary">Avg score Δ</p>
                  <p className="mt-1 text-sm">
                    <DeltaPill value={result.summary.avgDelta} />
                  </p>
                </div>
                <div className="rounded-card border border-success/20 bg-success-soft p-3">
                  <p className="text-xs text-success">Improved</p>
                  <p className="font-heading mt-1 text-lg font-bold text-success">{result.summary.improved}</p>
                </div>
                <div className="rounded-card border border-error/20 bg-error-soft p-3">
                  <p className="text-xs text-error">Regressed</p>
                  <p className="font-heading mt-1 text-lg font-bold text-error">{result.summary.regressed}</p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 rounded-card border border-border p-3 text-sm">
                <div>
                  <p className="text-xs text-text-secondary">Latency Δ</p>
                  <DeltaPill value={result.operational.delta.avgLatencyMs} suffix="ms" />
                </div>
                <div>
                  <p className="text-xs text-text-secondary">Tokens Δ</p>
                  <DeltaPill value={result.operational.delta.totalTokensPct} suffix="%" />
                </div>
                <div>
                  <p className="text-xs text-text-secondary">Cost Δ</p>
                  <DeltaPill value={result.operational.delta.totalCostPct} suffix="%" />
                </div>
              </div>

              <SignificanceBanner stats={result.stats} />

              <p className="rounded-control bg-background p-3 text-sm text-text-secondary">{result.diagnostics.conclusion}</p>

              <div>
                <h4 className="mb-2 text-[10.5px] font-semibold uppercase tracking-wide text-text-tertiary">
                  Case diffs ({result.cases.length}, worst regressions first)
                </h4>
                <div className="overflow-hidden rounded-card border border-border">
                  <table className="w-full text-xs">
                    <thead className="bg-background text-left uppercase tracking-wide text-text-tertiary">
                      <tr>
                        <th className="px-2 py-2 font-medium">Case</th>
                        <th className="w-12 px-2 py-2 text-right font-medium">A</th>
                        <th className="w-12 px-2 py-2 text-right font-medium">B</th>
                        <th className="w-16 px-2 py-2 text-right font-medium">Δ</th>
                        <th className="w-20 px-2 py-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.cases.slice(0, caseLimit).map((item) => (
                        <tr key={item.exampleId} className="border-t border-border">
                          <td className="max-w-0 truncate px-2 py-1.5 text-text-secondary" title={item.input ?? undefined}>
                            {item.input ?? item.exampleId}
                          </td>
                          <td className="px-2 py-1.5 text-right text-text-secondary">{item.scoreA.toFixed(2)}</td>
                          <td className="px-2 py-1.5 text-right text-text-secondary">{item.scoreB.toFixed(2)}</td>
                          <td className="px-2 py-1.5 text-right">
                            <DeltaPill value={item.delta} />
                          </td>
                          <td className="px-2 py-1.5">
                            <StatusBadge status={item.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {result.cases.length > caseLimit ? (
                  <button
                    type="button"
                    onClick={() => setCaseLimit((value) => value + CASE_DIFF_PAGE_SIZE)}
                    className="mt-2 text-sm font-medium text-accent"
                  >
                    Show {Math.min(CASE_DIFF_PAGE_SIZE, result.cases.length - caseLimit)} more →
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
