import { ChevronRight, Clock3, Info, LockKeyhole } from "lucide-react";
import Link from "next/link";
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
    return "Not available";
  }

  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return value;
  }

  return new Date(timestamp).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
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
    definitionSource: detail.definitionSource ?? base.definitionSource,
    selectionStorage: detail.selectionStorage ?? base.selectionStorage,
    requiredInputs: detail.requiredInputs.length > 0 ? detail.requiredInputs : base.requiredInputs,
    scoringMethod: detail.scoringMethod ?? base.scoringMethod,
    passCondition: detail.passCondition ?? base.passCondition,
    rubricId: detail.rubricId ?? base.rubricId,
    rubricVersion: detail.rubricVersion ?? base.rubricVersion,
    runtimeInputs: detail.runtimeInputs.length > 0 ? detail.runtimeInputs : base.runtimeInputs,
  };
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 border-b border-gray-100 py-3 last:border-b-0 sm:grid-cols-[180px_1fr] sm:gap-6">
      <dt className="text-sm text-gray-500">{label}</dt>
      <dd className="text-sm font-medium text-gray-900">{value}</dd>
    </div>
  );
}

function TextDefinition({
  title,
  description,
  value,
  emptyLabel,
}: {
  title: string;
  description: string;
  value: string | null;
  emptyLabel: string;
}) {
  return (
    <section className="border-t border-gray-200 pt-6">
      <div className="mb-3">
        <h2 className="text-base font-semibold text-gray-900">{title}</h2>
        <p className="mt-1 text-sm text-gray-500">{description}</p>
      </div>
      <div className="max-h-[440px] overflow-auto rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
        {value ? (
          <pre className="whitespace-pre-wrap break-words font-mono text-sm leading-6 text-gray-700">
            {value}
          </pre>
        ) : (
          <p className="text-sm text-gray-500">{emptyLabel}</p>
        )}
      </div>
    </section>
  );
}

function ValueList({ values, emptyLabel }: { values: string[]; emptyLabel: string }) {
  if (values.length === 0) {
    return <p className="text-sm text-gray-500">{emptyLabel}</p>;
  }

  return (
    <ul className="space-y-2 text-sm text-gray-800">
      {values.map((value) => (
        <li key={value} className="flex gap-2">
          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-gray-400" />
          <span>{value}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function MetricDetailPage({ params }: MetricDetailPageProps) {
  const { id } = await params;

  let allMetrics: DashboardMetricItem[] = [];
  let selectedMetric: DashboardMetricItem | null = null;

  try {
    allMetrics = await fetchDashboardMetrics();
    selectedMetric = allMetrics.find((metric) => metric.id === id || metric.name === id) ?? null;
  } catch {
    try {
      allMetrics = await loadEvalFrameworkMetrics();
      selectedMetric = allMetrics.find((metric) => metric.id === id || metric.name === id) ?? null;
    } catch {
      // The not-found state below handles unavailable metric sources.
    }
  }

  if (!selectedMetric) {
    notFound();
  }

  if (!selectedMetric.prompt || !selectedMetric.rubric || selectedMetric.description.length === 0) {
    try {
      const detail = await fetchDashboardMetricDetail(selectedMetric.id);
      selectedMetric = mergeMetricDetails(selectedMetric, detail);
    } catch {
      try {
        const detail = await loadEvalFrameworkMetricById(selectedMetric.id);
        selectedMetric = mergeMetricDetails(selectedMetric, detail);
      } catch {
        // Keep the list response when no richer definition is available.
      }
    }
  }

  const reasoningMode =
    selectedMetric.stepByStepReasoning === null
      ? "Not applicable"
      : selectedMetric.stepByStepReasoning
        ? "Step-by-step reasoning"
        : "Direct reasoning";

  return (
    <div className="mx-auto max-w-5xl pb-10">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm">
        <Link href="/dashboard/metrics" className="text-gray-500 transition hover:text-gray-900">
          Metrics
        </Link>
        <ChevronRight className="h-4 w-4 text-gray-400" aria-hidden="true" />
        <span className="font-medium text-gray-900">{selectedMetric.name}</span>
      </nav>

      <header className="mt-6 border-b border-gray-200 pb-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-gray-950">{selectedMetric.name}</h1>
              <Badge className="rounded-full bg-gray-100 px-2.5 py-0.5 text-gray-700">
                {selectedMetric.type}
              </Badge>
            </div>
            <p className="mt-2 text-sm leading-6 text-gray-600">
              {selectedMetric.description || "No description was provided for this metric."}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 text-sm text-gray-500">
            <Clock3 className="h-4 w-4" aria-hidden="true" />
            Updated {formatMetricDate(selectedMetric.updatedAt)}
          </div>
        </div>
      </header>

      <div className="mt-6 flex gap-3 rounded-lg bg-gray-100 px-4 py-3 text-sm text-gray-700">
        <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-medium text-gray-900">Qwery Eval metric definitions are read-only</p>
          <p className="mt-0.5 leading-5">
            This page shows the exact configuration used by the evaluation framework. It cannot be modified here.
          </p>
        </div>
      </div>

      <main className="mt-8 space-y-8">
        <section>
          <div className="mb-2 flex items-center gap-2">
            <h2 className="text-base font-semibold text-gray-900">Configuration</h2>
            <Info className="h-4 w-4 text-gray-400" aria-hidden="true" />
          </div>
          <dl>
            <DetailRow label="Evaluation level" value={selectedMetric.level} />
            <DetailRow label="Metric type" value={selectedMetric.type} />
            <DetailRow label="Judge model" value={selectedMetric.model ?? "Not required"} />
            <DetailRow
              label="Number of AI judges"
              value={selectedMetric.judgeCount === null ? "Not required" : String(selectedMetric.judgeCount)}
            />
            <DetailRow label="Reasoning mode" value={reasoningMode} />
            <DetailRow
              label="Used in projects"
              value={selectedMetric.projectCount === null ? "Not available" : String(selectedMetric.projectCount)}
            />
            <DetailRow label="Managed by" value={selectedMetric.owner ?? "Qwery Eval"} />
            <DetailRow
              label="Definition source"
              value={selectedMetric.definitionSource ?? "Backend metric definition"}
            />
          </dl>

          {selectedMetric.tags.length > 0 ? (
            <div className="grid gap-2 border-t border-gray-100 py-3 sm:grid-cols-[180px_1fr] sm:gap-6">
              <p className="text-sm text-gray-500">Applies to</p>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {selectedMetric.tags.map((tag) => (
                  <span key={`${selectedMetric.id}-detail-${tag}`} className="text-sm font-medium text-gray-800">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </section>

        <section className="border-t border-gray-200 pt-6">
          <h2 className="text-base font-semibold text-gray-900">How it is configured and saved</h2>
          <p className="mt-1 text-sm text-gray-500">
            The metric definition and the pipeline selection are stored separately.
          </p>
          <dl className="mt-3">
            <DetailRow
              label="Definition"
              value={
                selectedMetric.definitionSource ??
                "Returned by the backend metric-definition endpoint"
              }
            />
            <DetailRow
              label="Pipeline selection"
              value={
                selectedMetric.selectionStorage ??
                "Saved as a selected metric ID in the evaluator configuration"
              }
            />
            {selectedMetric.rubricId ? (
              <DetailRow
                label="Rubric"
                value={`${selectedMetric.rubricId}${selectedMetric.rubricVersion ? ` v${selectedMetric.rubricVersion}` : ""}`}
              />
            ) : null}
          </dl>
        </section>

        <section className="grid gap-8 border-t border-gray-200 pt-6 md:grid-cols-2">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Required evidence</h2>
            <p className="mt-1 text-sm text-gray-500">Inputs the evaluator needs to produce a meaningful result.</p>
            <div className="mt-4">
              <ValueList
                values={selectedMetric.requiredInputs}
                emptyLabel="The backend did not declare required inputs."
              />
            </div>
          </div>
          <div>
            <h2 className="text-base font-semibold text-gray-900">Scoring behavior</h2>
            <p className="mt-1 text-sm text-gray-500">The execution path used when an evaluation runs.</p>
            <p className="mt-4 text-sm leading-6 text-gray-800">
              {selectedMetric.scoringMethod ?? "The backend did not describe the scoring implementation."}
            </p>
            <p className="mt-2 text-sm font-medium text-gray-900">
              {selectedMetric.passCondition ?? "No pass condition was provided."}
            </p>
          </div>
        </section>

        {selectedMetric.type === "LLM" ? (
          <>
            <section className="border-t border-gray-200 pt-6">
              <h2 className="text-base font-semibold text-gray-900">Runtime prompt contents</h2>
              <p className="mt-1 text-sm text-gray-500">
                The prompt is generated for each run from this evidence; it is not saved as one static text block.
              </p>
              <div className="mt-4">
                <ValueList
                  values={selectedMetric.runtimeInputs}
                  emptyLabel="Runtime evidence fields were not declared."
                />
              </div>
            </section>

            <TextDefinition
              title="Score guidelines"
              description="Metric-specific criteria appended to the versioned judge rubric."
              value={selectedMetric.prompt}
              emptyLabel="This rubric uses only the shared judge instructions."
            />
          </>
        ) : null}
      </main>
    </div>
  );
}
