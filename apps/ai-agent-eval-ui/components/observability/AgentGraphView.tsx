"use client";

import { ObservabilityTrace } from "@/types/observability";

type AgentGraphViewProps = {
  traces: ObservabilityTrace[];
};

export function AgentGraphView({ traces }: AgentGraphViewProps) {
  const hasData = traces.length > 0;

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold text-gray-900">Agent Graph</h2>
      <p className="mt-2 text-sm text-gray-600">
        Mock graph nodes were removed.
      </p>
      <p className="mt-1 text-sm text-gray-500">
        {hasData
          ? "Trace data is available, but graph rendering is disabled until backend graph relationships are provided."
          : "No traces loaded yet."}
      </p>
    </section>
  );
}
