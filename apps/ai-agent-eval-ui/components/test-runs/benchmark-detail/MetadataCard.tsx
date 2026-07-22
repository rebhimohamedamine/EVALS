"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { Copy } from "lucide-react";

import type { BenchmarkRunDetail } from "@/types/evaluation-run-series";
import { formatLatency } from "./format";

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between border-t border-border px-5 py-3 text-[13px] first:border-t-0 sm:px-6">
      <span className="text-text-secondary">{label}</span>
      <span className="font-medium text-text-primary">{value}</span>
    </div>
  );
}

/**
 * "Database" here is the same value shown as "Domain" in the table row and
 * breakdown panels (item.connector) — this dataset has no separate database
 * field. "Tags" isn't a real field either: rather than inventing tag data,
 * difficulty/domain get the chip treatment directly in their own rows.
 */
export function MetadataCard({
  item,
  detail,
}: {
  item: BenchmarkRunDetail["cases"][number];
  detail: BenchmarkRunDetail;
}) {
  const [copied, setCopied] = useState(false);

  async function copyRunId() {
    try {
      await navigator.clipboard.writeText(detail.run.id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard permission denied/unavailable — no-op.
    }
  }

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
      <Row label="Database" value={item.connector} />
      <Row label="Runtime" value={formatLatency(item.latencyMs)} />
      <Row label="Benchmark Version" value={detail.run.version ?? "—"} />
      <Row
        label="Run ID"
        value={
          <button
            type="button"
            onClick={() => void copyRunId()}
            className="inline-flex items-center gap-1 font-mono text-xs text-text-secondary transition-colors hover:text-accent"
          >
            {copied ? "Copied" : detail.run.id.slice(0, 8)}
            <Copy className="h-3 w-3" />
          </button>
        }
      />
    </div>
  );
}
