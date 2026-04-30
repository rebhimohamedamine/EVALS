import { notFound } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { fetchDashboardMetricDetail, fetchDashboardMetrics } from "@/lib/api/dashboard";
import { loadEvalFrameworkMetricById, loadEvalFrameworkMetrics } from "@/lib/server/eval-framework-metrics";
import { DashboardMetricItem } from "@/types/observability";

type MetricDetailPageProps = {
  params: Promise<{
    id: string;
  }>;
};

function formatMetricDate(value: string | null) {
  if (!value) {
    return "-";
  }

  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return value;
  }

  return new Date(timestamp).toLocaleDateString("en-US", {
    month: "numeric",
    day: "numeric",
    year: "2-digit",
  });
}

function mergeMetricDetails(base: DashboardMetricItem, detail: DashboardMetricItem | null) {
  if (!detail) {
    return base;
  }

  return {
    ...base,
    ...detail,
    description: detail.description || base.description,
    tags: detail.tags.length > 0 ? detail.tags : base.tags,
    projectCount: detail.projectCount ?? base.projectCount,
    owner: detail.owner ?? base.owner,
    ownerInitials: detail.ownerInitials ?? base.ownerInitials,
    updatedAt: detail.updatedAt ?? base.updatedAt,
    prompt: detail.prompt ?? base.prompt,
    rubric: detail.rubric ?? base.rubric,
    model: detail.model ?? base.model,
    judgeCount: detail.judgeCount ?? base.judgeCount,
    stepByStepReasoning: detail.stepByStepReasoning ?? base.stepByStepReasoning,
  };
}

function renderPromptBlock(title: string, value: string | null, emptyLabel: string) {
  return (
    <section className="rounded-xl border border-gray-200 bg-gray-50/80 p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        <span className="text-xs font-medium uppercase tracking-wide text-gray-400">
          {value ? "Available" : "Not provided"}
        </span>
      </div>
      <div className="mt-3 max-h-[360px] overflow-auto rounded-lg border border-gray-200 bg-white p-4">
        {value ? (
          <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-6 text-gray-700">
            {value}
          </pre>
        ) : (
          <p className="text-sm text-gray-500">{emptyLabel}</p>
        )}
      </div>
    </section>
  );
}

export default async function MetricDetailPage({ params }: MetricDetailPageProps) {
  const { id } = await params;

  let allMetrics: DashboardMetricItem[] = [];
  let selectedMetric: DashboardMetricItem | null = null;

  try {
    allMetrics = await fetchDashboardMetrics();
    const fromList = allMetrics.find((m) => m.id === id || m.name === id);
    if (fromList) {
      selectedMetric = fromList;
    }
  } catch {
    try {
      allMetrics = await loadEvalFrameworkMetrics();
      const fromList = allMetrics.find((m) => m.id === id || m.name === id);
      if (fromList) {
        selectedMetric = fromList;
      }
    } catch {
      // ignore
    }
  }

  if (!selectedMetric) {
    notFound();
  }

  if (
    !selectedMetric.prompt ||
    !selectedMetric.rubric ||
    selectedMetric.description.length === 0
  ) {
    try {
      const detail = await fetchDashboardMetricDetail(selectedMetric.id);
      selectedMetric = mergeMetricDetails(selectedMetric, detail);
    } catch {
      try {
        const detail = await loadEvalFrameworkMetricById(selectedMetric.id);
        selectedMetric = mergeMetricDetails(selectedMetric, detail);
      } catch {
        // keep selectedMetric as-is
      }
    }
  }

  return (
    <div className="space-y-5 max-w-4xl">
      <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">{selectedMetric.name}</h1>
            <p className="mt-2 text-sm leading-6 text-gray-600">
              {selectedMetric.description || "No description was provided by the backend for this metric."}
            </p>
          </div>
          <Badge className="rounded-full bg-gray-900 px-3 py-1 text-white">{selectedMetric.type}</Badge>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <article className="rounded-xl border border-gray-200 bg-gray-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">Level</p>
            <p className="mt-1 text-sm font-semibold text-gray-900">{selectedMetric.level}</p>
          </article>
          <article className="rounded-xl border border-gray-200 bg-gray-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">Projects Used</p>
            <p className="mt-1 text-sm font-semibold text-gray-900">{selectedMetric.projectCount ?? "-"}</p>
          </article>
          <article className="rounded-xl border border-gray-200 bg-gray-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">Owner</p>
            <p className="mt-1 text-sm font-semibold text-gray-900">{selectedMetric.owner ?? "-"}</p>
          </article>
          <article className="rounded-xl border border-gray-200 bg-gray-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">Last Edit</p>
            <p className="mt-1 text-sm font-semibold text-gray-900">
              {formatMetricDate(selectedMetric.updatedAt)}
            </p>
          </article>
          <article className="rounded-xl border border-gray-200 bg-gray-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">Judge Model</p>
            <p className="mt-1 text-sm font-semibold text-gray-900">{selectedMetric.model ?? "-"}</p>
          </article>
          <article className="rounded-xl border border-gray-200 bg-gray-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">AI Judges</p>
            <p className="mt-1 text-sm font-semibold text-gray-900">{selectedMetric.judgeCount ?? "-"}</p>
          </article>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {selectedMetric.tags.map((tag) => (
            <Badge key={`${selectedMetric.id}-detail-${tag}`} className="bg-gray-100 text-gray-700">
              {tag}
            </Badge>
          ))}
          {selectedMetric.stepByStepReasoning !== null ? (
            <Badge className="bg-blue-50 text-blue-700">
              {selectedMetric.stepByStepReasoning ? "Step-by-step reasoning" : "Direct reasoning"}
            </Badge>
          ) : null}
        </div>
      </section>

      {renderPromptBlock(
        "Prompt",
        selectedMetric.prompt,
        "This metric did not include a prompt payload in the backend response.",
      )}

      {renderPromptBlock(
        "Rubric",
        selectedMetric.rubric,
        "This metric did not include rubric criteria in the backend response.",
      )}
    </div>
  );
}