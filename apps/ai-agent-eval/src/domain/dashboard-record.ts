export type DashboardRecordId = string & { readonly __brand: "DashboardRecordId" };

export type DashboardWidgetType = "chart" | "number" | "table" | "section";
export type DashboardAnalysisMode = "compare" | "combine";
export type DashboardChartType = "line" | "bar" | "area";
export type DashboardAggregation = "count" | "average" | "sum" | "minimum" | "maximum";

export type DashboardWidgetLayout = {
  x: number;
  y: number;
  w: number;
  h: number;
};

export type DashboardWidget = {
  id: string;
  type: DashboardWidgetType;
  title: string;
  description?: string;
  metricId?: string;
  metricName?: string;
  projectIds: string[];
  analysisMode: DashboardAnalysisMode;
  chartType?: DashboardChartType;
  aggregation?: DashboardAggregation;
  layout?: DashboardWidgetLayout;
};

export type DashboardRecord = {
  id: DashboardRecordId;
  projectId: string;
  name: string;
  owner: string;
  widgets: DashboardWidget[];
  createdAt: string;
  updatedAt: string;
};
