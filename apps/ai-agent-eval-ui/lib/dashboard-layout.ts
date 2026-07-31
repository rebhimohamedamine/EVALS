import type {
  DashboardWidget,
  DashboardWidgetLayout,
  DashboardWidgetType,
} from "@/types/dashboard-record";

const DEFAULT_SIZE: Record<DashboardWidgetType, Pick<DashboardWidgetLayout, "w" | "h">> = {
  chart: { w: 6, h: 10 },
  table: { w: 6, h: 8 },
  number: { w: 3, h: 4 },
  section: { w: 12, h: 3 },
};

const MIN_SIZE: Record<DashboardWidgetType, { minW: number; minH: number }> = {
  chart: { minW: 3, minH: 6 },
  table: { minW: 3, minH: 4 },
  number: { minW: 2, minH: 3 },
  section: { minW: 4, minH: 2 },
};

export function defaultWidgetSize(type: DashboardWidgetType) {
  return DEFAULT_SIZE[type];
}

export function widgetMinSize(type: DashboardWidgetType) {
  return MIN_SIZE[type];
}

export function nextWidgetLayout(
  widgets: DashboardWidget[],
  type: DashboardWidgetType,
): DashboardWidgetLayout {
  const size = defaultWidgetSize(type);
  const nextY = widgets.reduce((max, widget) => {
    const layout = widget.layout ?? { x: 0, y: 0, w: 6, h: 6 };
    return Math.max(max, layout.y + layout.h);
  }, 0);

  return {
    x: 0,
    y: nextY,
    w: size.w,
    h: size.h,
  };
}

export function normalizeWidgets(widgets: DashboardWidget[]): DashboardWidget[] {
  let cursorY = 0;

  return widgets.map((widget) => {
    if (widget.layout) {
      cursorY = Math.max(cursorY, widget.layout.y + widget.layout.h);
      return widget;
    }

    const size = defaultWidgetSize(widget.type);
    const layout = { x: 0, y: cursorY, w: size.w, h: size.h };
    cursorY += size.h;
    return { ...widget, layout };
  });
}
