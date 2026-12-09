"use client";

import type { ReactNode } from "react";

import type { BenchmarkRunDetail } from "@/types/evaluation-run-series";
import { CopyableId } from "./CopyableId";
import { formatLatency } from "./format";

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between border-t border-border px-5 py-3 text-[13px] first:border-t-0 sm:px-6">
      <span className="text-text-secondary">{label}</span>
      <span className="font-medium text-text-primary">{value}</span>
    </div>
  );
}

/** Case / run model display — never the Spider/BIRD db id. */
export function caseModelLabel(
  item: Pick<BenchmarkRunDetail["cases"][number], "model">,
  runModel?: string | null,
) {
  return item.model?.trim() || runModel?.trim() || "—";
}

/**
 * Case metadata panel. "Model" is permanent — the LLM used for this case.
 * Domain holds Spider/BIRD schema ids (not the model).
 */
export function MetadataCard({
  item,
  seriesVersion,
  runModel,
}: {
  item: BenchmarkRunDetail["cases"][number];
  /** UI version number from the test-runs series (detail.run.version is often null). */
  seriesVersion?: number | string | null;
  /** Run-level model fallback when a case payload omits it. */
  runModel?: string | null;
}) {
  const model = caseModelLabel(item, runModel);

  return (
    <div className="overflow-hidden rounded-card border border-border">
      <div className="border-b border-border px-5 py-3 sm:px-6">
        <h4 className="font-heading text-[13px] font-semibold text-text-primary">Details</h4>
      </div>
      <Row
        label="Difficulty"
        value={
          <span className="rounded-full bg-border/50 px-2.5 py-0.5 text-xs font-medium capitalize text-text-secondary">
            {item.difficulty}
          </span>
        }
      />
      <Row
        label="Domain"
        value={
          <span className="rounded-full bg-border/50 px-2.5 py-0.5 text-xs font-medium text-text-secondary">
            {item.domain}
          </span>
        }
      />
      <Row
        label="Model"
        value={
          <span className="max-w-[220px] truncate font-mono text-xs text-text-primary" title={model}>
            {model}
          </span>
        }
      />
      <Row label="Runtime" value={formatLatency(item.latencyMs)} />
      <Row
        label="Benchmark version"
        value={seriesVersion != null ? `v${seriesVersion}` : "—"}
      />
      <Row
        label="Example ID"
        value={<CopyableId value={item.exampleId} truncate={0} className="max-w-[180px] truncate" />}
      />
      {item.caseId !== item.exampleId ? (
        <Row label="Case ID" value={<span className="font-mono text-xs">{item.caseId}</span>} />
      ) : null}
    </div>
  );
}
