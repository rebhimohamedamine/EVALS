export type MonitorId = string & { readonly __brand: "MonitorId" };

export type Monitor = {
  id: MonitorId;
  projectId: string;
  streamId: string;
  name: string;
  rubricId: string | null;
  metricPackId: string | null;
  sampleRate: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type MonitorEvalResult = {
  id: string;
  monitorId: MonitorId;
  projectId: string;
  traceId: string;
  runId: string;
  score: number;
  passed: boolean;
  metrics: Array<{
    metric: string;
    score: number;
    passed: boolean;
    detail?: string;
  }>;
  createdAt: string;
};

export function monitorRunId(monitorId: string, traceId: string): string {
  return `monitor:${monitorId}:${traceId}`;
}
