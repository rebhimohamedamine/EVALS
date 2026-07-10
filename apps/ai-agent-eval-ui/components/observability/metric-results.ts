export type MetricResultColumn = {
  key: string;
  label: string;
};

export type MetricResultValue = {
  display: number | string;
  score?: number;
  passed?: boolean;
  detail?: string;
  labels?: Record<string, string>;
  details?: Record<string, unknown>;
  level?: "Session" | "Trace" | "Span";
  metricLabel?: string;
  version?: string;
};

export type MetricResultValues = Record<string, Record<string, MetricResultValue>>;

export type MetricFeedbackContext = {
  projectId: string;
  metricName: string;
  sourceType: "eval_run" | "monitor" | "trace_eval" | "observability";
  sourceId: string;
  entityLevel: "case" | "span" | "trace" | "session";
  entityId: string;
  traceId?: string;
  spanId?: string;
  automatedScore?: number | null;
  automatedLabel?: string | null;
  automatedReason?: string | null;
};

export type MetricFeedbackPageState = {
  context: MetricFeedbackContext;
  value: MetricResultValue;
  subjectInput?: unknown;
  subjectOutput?: unknown;
};

export type MetricFeedbackContextInput = {
  projectId: string;
  streamId: string;
  metricKey: string;
  entityLevel: "trace" | "session" | "span";
  entityId: string;
  traceId?: string;
  spanId?: string;
  value?: MetricResultValue;
};

export function buildMetricFeedbackContext(
  input: MetricFeedbackContextInput,
): MetricFeedbackContext | undefined {
  if (!input.value) return undefined;

  const rationale =
    typeof input.value.details?.rationale === "string"
      ? input.value.details.rationale
      : typeof input.value.details?.reasoning === "string"
        ? input.value.details.reasoning
        : null;

  return {
    projectId: input.projectId,
    metricName: input.metricKey,
    sourceType: "observability",
    sourceId: input.streamId,
    entityLevel: input.entityLevel,
    entityId: input.entityId,
    traceId: input.traceId,
    spanId: input.spanId,
    automatedScore:
      typeof input.value.score === "number" ? input.value.score : null,
    automatedLabel: input.value.labels?.judge_label ?? null,
    automatedReason: input.value.detail ?? rationale,
  };
}
