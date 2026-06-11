"use client";

import { useEffect } from "react";
import { SlidersHorizontal, X } from "lucide-react";

import { LLMJudgeIntegrations } from "@/components/integrations/LLMJudgeIntegrations";
import type { LLMJudgeIntegration } from "@/lib/api/evaluation";

export function MetricConfigurationDrawer({
  open,
  projectId,
  integrations,
  onClose,
  onIntegrationsChange,
}: {
  open: boolean;
  projectId: string;
  integrations: LLMJudgeIntegration[];
  onClose: () => void;
  onIntegrationsChange: (integrations: LLMJudgeIntegration[]) => void;
}) {
  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-950/35 backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="metric-configuration-title"
        className="absolute inset-y-0 right-0 flex w-full flex-col border-l border-gray-200 bg-gray-50 shadow-2xl sm:w-[min(760px,78vw)] lg:w-[min(860px,58vw)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-4 border-b border-gray-200 bg-white px-5 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
              <SlidersHorizontal className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 id="metric-configuration-title" className="truncate text-lg font-semibold text-gray-950">
                Metric configuration
              </h2>
              <p className="text-sm text-gray-500">
                Connect the LLM provider used to evaluate your logs.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 transition hover:bg-gray-100 hover:text-gray-900"
            aria-label="Close metric configuration"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <LLMJudgeIntegrations
            projectId={projectId}
            initialIntegrations={integrations}
            compact
            onIntegrationsChange={onIntegrationsChange}
          />
        </div>
      </aside>
    </div>
  );
}
