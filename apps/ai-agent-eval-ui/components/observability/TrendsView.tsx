"use client";

import { ObservabilityTrace } from "@/types/observability";

type TrendsViewProps = {
  traces: ObservabilityTrace[];
};

export function TrendsView({ traces }: TrendsViewProps) {
  const hasData = traces.length > 0;

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold text-gray-900">Trends</h2>
      <p className="mt-2 text-sm text-gray-600">
        This tab is intentionally empty for now.
      </p>
      <p className="mt-1 text-sm text-gray-500">
        {hasData
          ? "Trace data is loaded, but trend visualizations are disabled until a backend trend endpoint is added."
          : "No traces loaded yet."}
      </p>
    </section>
  );
}
