"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";

import { exportRunAsJson, exportRunAsMarkdown, exportRunAsPdf } from "@/lib/red-team/report-export";
import type { DashboardRun } from "@/types/red-team-dashboard";

type RedTeamExportButtonsProps = {
  run: DashboardRun;
};

export function RedTeamExportButtons({ run }: RedTeamExportButtonsProps) {
  const [exportingPdf, setExportingPdf] = useState(false);

  async function handlePdfExport() {
    setExportingPdf(true);
    try {
      await exportRunAsPdf(run);
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <div className="flex items-center gap-1 rounded-md border border-[rgb(var(--rt-border))] p-0.5 text-[calc(11px*var(--rt-font-scale))]">
      <Download className="ml-1 h-3.5 w-3.5 text-[rgb(var(--rt-muted))]" aria-hidden />
      <button
        type="button"
        onClick={() => exportRunAsJson(run)}
        className="rounded px-1.5 py-1 text-[rgb(var(--rt-muted))] hover:bg-[rgb(var(--rt-muted)/0.1)] hover:text-[rgb(var(--rt-foreground))]"
      >
        JSON
      </button>
      <button
        type="button"
        onClick={() => exportRunAsMarkdown(run)}
        className="rounded px-1.5 py-1 text-[rgb(var(--rt-muted))] hover:bg-[rgb(var(--rt-muted)/0.1)] hover:text-[rgb(var(--rt-foreground))]"
      >
        Markdown
      </button>
      <button
        type="button"
        disabled={exportingPdf}
        onClick={() => void handlePdfExport()}
        className="flex items-center gap-1 rounded px-1.5 py-1 text-[rgb(var(--rt-muted))] hover:bg-[rgb(var(--rt-muted)/0.1)] hover:text-[rgb(var(--rt-foreground))] disabled:opacity-50"
      >
        {exportingPdf ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
        PDF
      </button>
    </div>
  );
}
