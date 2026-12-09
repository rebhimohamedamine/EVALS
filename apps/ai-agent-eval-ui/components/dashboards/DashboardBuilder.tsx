"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BarChart3,
  FolderKanban,
  Hash,
  LayoutDashboard,
  LayoutGrid,
  Save,
  Table2,
  X,
} from "lucide-react";
import type { Layout } from "react-grid-layout";

import { DashboardChartPreview } from "@/components/dashboards/DashboardChartPreview";
import { DashboardMetricTable } from "@/components/dashboards/DashboardMetricTable";
import { DashboardWidgetCanvas } from "@/components/dashboards/DashboardWidgetCanvas";
import { nextWidgetLayout, normalizeWidgets } from "@/lib/dashboard-layout";
import { updateDashboardRecord } from "@/lib/api/dashboard-records";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  DashboardAggregation,
  DashboardAnalysisMode,
  DashboardChartType,
  DashboardRecord,
  DashboardWidget,
  DashboardWidgetType,
} from "@/types/dashboard-record";

export type DashboardMetricOption = {
  id: string;
  name: string;
  description?: string;
  source: string;
};

export type DashboardProjectOption = {
  projectId: string;
  name: string;
};

type DashboardBuilderProps = {
  projectId: string;
  projectName: string;
  dashboard: DashboardRecord;
  metrics: DashboardMetricOption[];
  projects: DashboardProjectOption[];
  loadError?: string | null;
};

type DraftWidget = {
  type: DashboardWidgetType;
  title: string;
  description: string;
  metricId: string;
  projectIds: string[];
  analysisMode: DashboardAnalysisMode;
  chartType: DashboardChartType;
  aggregation: DashboardAggregation;
};

const WIDGET_OPTIONS: Array<{
  type: DashboardWidgetType;
  label: string;
  icon: typeof BarChart3;
}> = [
  { type: "chart", label: "Chart", icon: BarChart3 },
  { type: "number", label: "Number", icon: Hash },
  { type: "table", label: "Table", icon: Table2 },
  { type: "section", label: "Section", icon: LayoutGrid },
];

const CHART_TYPES: Array<{ value: DashboardChartType; label: string }> = [
  { value: "line", label: "Line Chart" },
  { value: "bar", label: "Bar Chart" },
  { value: "area", label: "Area Chart" },
];

const AGGREGATIONS: Array<{ value: DashboardAggregation; label: string }> = [
  { value: "count", label: "Count" },
  { value: "average", label: "Average" },
  { value: "sum", label: "Sum" },
  { value: "minimum", label: "Minimum" },
  { value: "maximum", label: "Maximum" },
];

function createEmptyDraft(type: DashboardWidgetType, projectId: string): DraftWidget {
  return {
    type,
    title: "",
    description: "",
    metricId: "",
    projectIds: [projectId],
    analysisMode: "compare",
    chartType: "line",
    aggregation: "average",
  };
}

function sidebarTitle(type: DashboardWidgetType) {
  if (type === "chart") return "Create chart";
  if (type === "table") return "Create metric list table";
  if (type === "number") return "Create number";
  return "Create section";
}

function sidebarDescription(type: DashboardWidgetType) {
  if (type === "chart") return "Track metrics and performance using charts.";
  if (type === "table") return "Pick a project metric, then compare or aggregate across projects.";
  if (type === "number") return "Show a single aggregated metric value.";
  return "Group related widgets in a section.";
}

export function DashboardBuilder({
  projectId,
  projectName,
  dashboard,
  metrics,
  projects,
  loadError = null,
}: DashboardBuilderProps) {
  const router = useRouter();
  const [widgets, setWidgets] = useState(() => normalizeWidgets(dashboard.widgets ?? []));
  const [draft, setDraft] = useState<DraftWidget | null>(null);
  const [showProjects, setShowProjects] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const selectedMetric = useMemo(
    () => metrics.find((metric) => metric.id === draft?.metricId) ?? null,
    [draft?.metricId, metrics],
  );

  const selectedProjects = useMemo(() => {
    if (!draft) return [];
    return projects.filter((project) => draft.projectIds.includes(project.projectId));
  }, [draft, projects]);

  const backHref = `/dashboard/projects/${encodeURIComponent(projectId)}/dashboard`;

  function openWidget(type: DashboardWidgetType) {
    setSaveError(null);
    setShowProjects(false);
    setDraft(createEmptyDraft(type, projectId));
  }

  function closeDraft() {
    setDraft(null);
    setShowProjects(false);
  }

  function selectMetric(metricId: string) {
    const metric = metrics.find((item) => item.id === metricId);
    if (!metric || !draft) return;
    setDraft({
      ...draft,
      metricId: metric.id,
      title: draft.title.trim().length > 0 ? draft.title : metric.name,
      description:
        draft.description.trim().length > 0
          ? draft.description
          : (metric.description ?? ""),
    });
  }

  function toggleProject(nextProjectId: string) {
    if (!draft) return;
    const exists = draft.projectIds.includes(nextProjectId);
    const projectIds = exists
      ? draft.projectIds.filter((id) => id !== nextProjectId)
      : [...draft.projectIds, nextProjectId];
    setDraft({
      ...draft,
      projectIds: projectIds.length > 0 ? projectIds : [projectId],
    });
  }

  function addWidget() {
    if (!draft || !selectedMetric || draft.title.trim().length === 0) return;

    const widget: DashboardWidget = {
      id: crypto.randomUUID(),
      type: draft.type,
      title: draft.title.trim(),
      description: draft.description.trim() || undefined,
      metricId: selectedMetric.id,
      metricName: selectedMetric.name,
      projectIds: draft.projectIds,
      analysisMode: draft.analysisMode,
      layout: nextWidgetLayout(widgets, draft.type),
      ...(draft.type === "chart" || draft.type === "table" || draft.type === "number"
        ? {
            chartType: draft.type === "chart" ? draft.chartType : undefined,
            aggregation: draft.aggregation,
          }
        : {}),
    };

    setWidgets((current) => [...current, widget]);
    setDirty(true);
    closeDraft();
  }

  function handleLayoutChange(layout: Layout) {
    setWidgets((current) => {
      const next = current.map((widget) => {
        const item = layout.find((entry) => entry.i === widget.id);
        if (!item) return widget;
        const currentLayout = widget.layout ?? { x: 0, y: 0, w: 6, h: 6 };
        if (
          currentLayout.x === item.x &&
          currentLayout.y === item.y &&
          currentLayout.w === item.w &&
          currentLayout.h === item.h
        ) {
          return widget;
        }
        return {
          ...widget,
          layout: { x: item.x, y: item.y, w: item.w, h: item.h },
        };
      });

      const changed = next.some((widget, index) => widget !== current[index]);
      if (changed) {
        queueMicrotask(() => setDirty(true));
      }
      return changed ? next : current;
    });
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await updateDashboardRecord(dashboard.id, { widgets });
      setDirty(false);
      router.refresh();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Failed to save dashboard");
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    router.push(backHref);
  }

  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 bg-white px-4 py-3">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-[0.08em] text-gray-400">
            {projectName}
          </p>
          <h1 className="truncate text-lg font-semibold text-gray-950">{dashboard.name}</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-9 gap-1.5 px-3 text-[13px]"
            onClick={handleCancel}
          >
            <X className="h-4 w-4" />
            Cancel
          </Button>
          <Button
            type="button"
            className="h-9 gap-1.5 px-3 text-[13px]"
            disabled={saving || !dirty}
            onClick={handleSave}
          >
            <Save className="h-4 w-4" />
            {saving ? "Saving..." : "Save"}
          </Button>
        </div>
      </div>

      {loadError ? (
        <p
          className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800"
          data-test="dashboard-load-error"
        >
          Some data failed to load, so metrics or projects may be missing. {loadError}
        </p>
      ) : null}

      {saveError ? (
        <p className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {saveError}
        </p>
      ) : null}

      <div className="relative flex flex-1">
        <div className="min-w-0 flex-1 p-6">
          {widgets.length === 0 && !draft ? (
            <div className="flex h-full min-h-[420px] flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-white px-6 py-12 text-center">
              <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#1F4B4A]/10 text-[#1F4B4A]">
                <LayoutDashboard className="h-5 w-5" />
              </span>
              <h2 className="text-lg font-semibold text-gray-950">Build your dashboard</h2>
              <p className="mt-2 max-w-md text-sm text-gray-500">
                Choose a widget type below to start visualizing your metrics.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
                {WIDGET_OPTIONS.map((option) => {
                  const Icon = option.icon;
                  return (
                    <Button
                      key={option.type}
                      type="button"
                      variant="outline"
                      className="h-10 gap-2 px-4 text-[13px]"
                      onClick={() => openWidget(option.type)}
                      data-test={`dashboard-widget-${option.type}`}
                    >
                      <Icon className="h-4 w-4" />
                      {option.label}
                    </Button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {widgets.length > 0 ? (
                <DashboardWidgetCanvas
                  widgets={widgets}
                  projects={projects}
                  onLayoutChange={handleLayoutChange}
                  onRemove={(widgetId) => {
                    setWidgets((current) => current.filter((item) => item.id !== widgetId));
                    setDirty(true);
                  }}
                />
              ) : null}

              {draft ? (
                <DraftPreview
                  draft={draft}
                  metric={selectedMetric}
                  projects={selectedProjects}
                />
              ) : (
                <div className="flex flex-wrap gap-2">
                  {WIDGET_OPTIONS.map((option) => {
                    const Icon = option.icon;
                    return (
                      <Button
                        key={option.type}
                        type="button"
                        variant="outline"
                        className="h-9 gap-1.5 px-3 text-[13px]"
                        onClick={() => openWidget(option.type)}
                      >
                        <Icon className="h-4 w-4" />
                        Add {option.label.toLowerCase()}
                      </Button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {draft ? (
          <aside className="w-full max-w-md shrink-0 border-l border-gray-200 bg-white">
            <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-5 py-4">
              <div>
                <h2 className="text-base font-semibold text-gray-950">
                  {sidebarTitle(draft.type)}
                </h2>
                <p className="mt-1 text-sm text-gray-500">{sidebarDescription(draft.type)}</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label="Close"
                onClick={closeDraft}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div
              className="space-y-4 overflow-y-auto px-5 py-4"
              style={{ maxHeight: "calc(100vh - 10rem)" }}
            >
              <div>
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                  Metric <span className="text-red-500">*</span>
                </label>
                <select
                  className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-900"
                  value={draft.metricId}
                  onChange={(event) => selectMetric(event.target.value)}
                  data-test="dashboard-metric-select"
                >
                  <option value="">Select a metric</option>
                  {metrics.map((metric) => (
                    <option key={metric.id} value={metric.id}>
                      {metric.name}
                    </option>
                  ))}
                </select>
                {metrics.length === 0 ? (
                  <p className="mt-1.5 text-xs text-amber-700">
                    No metrics found for this project yet.
                  </p>
                ) : null}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                  Name <span className="text-red-500">*</span>
                </label>
                <Input
                  value={draft.title}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  placeholder="Action Completion"
                  className="h-9"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                  Description
                </label>
                <textarea
                  value={draft.description}
                  onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                  rows={3}
                  className="w-full rounded-md border border-gray-200 px-3 py-2 text-sm text-gray-900"
                  placeholder="Optional context for this widget"
                />
              </div>

              {draft.metricId ? (
                <>
                  <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50/80 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-gray-900">Projects</p>
                        <p className="text-xs text-gray-500">
                          Compare or aggregate this metric across projects.
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-8 gap-1.5 px-2.5 text-[12px]"
                        onClick={() => setShowProjects((open) => !open)}
                        data-test="dashboard-projects-button"
                      >
                        <FolderKanban className="h-3.5 w-3.5" />
                        Projects ({draft.projectIds.length})
                      </Button>
                    </div>

                    {selectedProjects.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedProjects.map((project) => (
                          <span
                            key={project.projectId}
                            className="inline-flex items-center rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700"
                          >
                            {project.name}
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {showProjects ? (
                      <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-gray-200 bg-white p-2">
                        {projects.map((project) => {
                          const checked = draft.projectIds.includes(project.projectId);
                          return (
                            <label
                              key={project.projectId}
                              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-gray-50"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleProject(project.projectId)}
                              />
                              <span className="truncate text-gray-800">{project.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    ) : null}

                    <div>
                      <p className="mb-2 text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                        Analysis mode
                      </p>
                      <div className="grid gap-2">
                        <label className="flex cursor-pointer gap-2 rounded-md border border-gray-200 bg-white p-3">
                          <input
                            type="radio"
                            name="analysisMode"
                            checked={draft.analysisMode === "compare"}
                            onChange={() => setDraft({ ...draft, analysisMode: "compare" })}
                          />
                          <span>
                            <span className="block text-sm font-medium text-gray-900">Compare</span>
                            <span className="block text-xs text-gray-500">
                              Metric will be compared across all selected projects.
                            </span>
                          </span>
                        </label>
                        <label className="flex cursor-pointer gap-2 rounded-md border border-gray-200 bg-white p-3">
                          <input
                            type="radio"
                            name="analysisMode"
                            checked={draft.analysisMode === "combine"}
                            onChange={() => setDraft({ ...draft, analysisMode: "combine" })}
                          />
                          <span>
                            <span className="block text-sm font-medium text-gray-900">
                              Aggregate
                            </span>
                            <span className="block text-xs text-gray-500">
                              Metric values will be aggregated from all selected projects.
                            </span>
                          </span>
                        </label>
                      </div>
                    </div>
                  </div>

                  {draft.type === "chart" || draft.type === "table" || draft.type === "number" ? (
                    <>
                      {draft.type === "chart" ? (
                        <div>
                          <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                            Chart Type
                          </label>
                          <select
                            className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-900"
                            value={draft.chartType}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                chartType: event.target.value as DashboardChartType,
                              })
                            }
                            data-test="dashboard-chart-type"
                          >
                            {CHART_TYPES.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : null}

                      <div>
                        <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
                          Aggregation
                        </label>
                        <select
                          className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-900"
                          value={draft.aggregation}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              aggregation: event.target.value as DashboardAggregation,
                            })
                          }
                          data-test="dashboard-aggregation"
                        >
                          {AGGREGATIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  ) : null}
                </>
              ) : null}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="h-8 px-3 text-[13px]"
                  onClick={closeDraft}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  className="h-8 px-3 text-[13px]"
                  disabled={!draft.metricId || draft.title.trim().length === 0}
                  onClick={addWidget}
                  data-test="dashboard-add-widget"
                >
                  Add to dashboard
                </Button>
              </div>
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}

function DraftPreview({
  draft,
  metric,
  projects,
}: {
  draft: DraftWidget;
  metric: DashboardMetricOption | null;
  projects: DashboardProjectOption[];
}) {
  if (!metric) {
    return (
      <div className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">
        Select a metric to preview this widget.
      </div>
    );
  }

  if (draft.type === "chart") {
    return (
      <div className="h-[360px]">
        <DashboardChartPreview
          title={draft.title.trim() || metric.name}
          metricId={metric.id}
          metricName={metric.name}
          chartType={draft.chartType}
          aggregation={draft.aggregation}
          analysisMode={draft.analysisMode}
          series={projects.map((project) => ({
            key: project.projectId,
            label: project.name,
          }))}
        />
      </div>
    );
  }

  return (
    <div className="h-[280px]">
      <DashboardMetricTable
        title={draft.title.trim() || metric.name}
        metricId={metric.id}
        metricName={metric.name}
        aggregation={draft.aggregation}
        analysisMode={draft.analysisMode}
        projects={projects}
      />
    </div>
  );
}
