"use client";

import GridLayout, {
  useContainerWidth,
  verticalCompactor,
  type Layout,
} from "react-grid-layout";
import "react-grid-layout/css/styles.css";

import { DashboardChartPreview } from "@/components/dashboards/DashboardChartPreview";
import { DashboardMetricTable } from "@/components/dashboards/DashboardMetricTable";
import { widgetMinSize } from "@/lib/dashboard-layout";
import type { DashboardWidget } from "@/types/dashboard-record";
import { X } from "lucide-react";

type DashboardProjectOption = {
  projectId: string;
  name: string;
};

type DashboardWidgetCanvasProps = {
  widgets: DashboardWidget[];
  projects: DashboardProjectOption[];
  onLayoutChange: (layout: Layout) => void;
  onRemove: (widgetId: string) => void;
};

export function DashboardWidgetCanvas({
  widgets,
  projects,
  onLayoutChange,
  onRemove,
}: DashboardWidgetCanvasProps) {
  const { width, containerRef, mounted } = useContainerWidth();

  const layout: Layout = widgets.map((widget) => {
    const mins = widgetMinSize(widget.type);
    const item = widget.layout ?? { x: 0, y: 0, w: 6, h: 6 };
    return {
      i: widget.id,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      minW: mins.minW,
      minH: mins.minH,
    };
  });

  return (
    <div
      ref={containerRef as React.RefObject<HTMLDivElement>}
      className="dashboard-widget-canvas min-h-[320px] w-full"
    >
      {mounted ? (
        <GridLayout
          width={width}
          layout={layout}
          gridConfig={{ cols: 12, rowHeight: 28, margin: [12, 12] }}
          dragConfig={{
            enabled: true,
            cancel: ".widget-no-drag",
            threshold: 4,
          }}
          resizeConfig={{
            enabled: true,
            handles: ["se", "e", "s"],
          }}
          compactor={verticalCompactor}
          onLayoutChange={onLayoutChange}
        >
          {widgets.map((widget) => (
            <div key={widget.id} className="group relative h-full">
              <button
                type="button"
                aria-label={`Remove ${widget.title}`}
                className="widget-no-drag absolute right-2 top-2 z-20 flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-500 opacity-0 shadow-sm transition hover:bg-red-50 hover:text-red-600 group-hover:opacity-100"
                onClick={(event) => {
                  event.stopPropagation();
                  onRemove(widget.id);
                }}
                onMouseDown={(event) => event.stopPropagation()}
              >
                <X className="h-3.5 w-3.5" />
              </button>
              <div className="h-full cursor-grab active:cursor-grabbing">
                <WidgetBody widget={widget} projects={projects} />
              </div>
            </div>
          ))}
        </GridLayout>
      ) : null}
    </div>
  );
}

function WidgetBody({
  widget,
  projects,
}: {
  widget: DashboardWidget;
  projects: DashboardProjectOption[];
}) {
  const selectedProjects = projects.filter((project) =>
    widget.projectIds.includes(project.projectId),
  );

  if (widget.type === "chart") {
    return (
      <DashboardChartPreview
        title={widget.title}
        metricId={widget.metricId ?? widget.metricName ?? ""}
        metricName={widget.metricName ?? "Metric"}
        chartType={widget.chartType ?? "line"}
        aggregation={widget.aggregation ?? "average"}
        analysisMode={widget.analysisMode}
        series={selectedProjects.map((project) => ({
          key: project.projectId,
          label: project.name,
        }))}
      />
    );
  }

  return (
    <DashboardMetricTable
      title={widget.title}
      metricId={widget.metricId ?? widget.metricName ?? ""}
      metricName={widget.metricName ?? "Metric"}
      aggregation={widget.aggregation ?? "average"}
      analysisMode={widget.analysisMode}
      projects={selectedProjects}
    />
  );
}
