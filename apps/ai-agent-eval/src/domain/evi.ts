// ─── Screen awareness ─────────────────────────────────────────────────────────

export type EviRoute =
  | "observability.logs"
  | "observability.trends"
  | "trace.detail"
  | "span.detail"
  | "session.detail"
  | "test_run.detail"
  | "test_run.compare"
  | "dataset.detail"
  | "experiment.detail"
  | "diagnostics.list"
  | "diagnostics.issue"
  | "metrics.detail"
  | "unknown";

export type EviEntityRef =
  | { type: "trace"; id: string }
  | { type: "span"; id: string; trace_id: string }
  | { type: "session"; id: string }
  | { type: "eval_run"; id: string }
  | { type: "eval_result"; id: string; run_id: string }
  | { type: "dataset"; id: string; kind: string }
  | { type: "experiment"; id: string }
  | { type: "diagnostic_issue"; id: string };

export type EviConfidence = "confirmed" | "strong" | "possible" | "unknown";

export type EviCurrentUIContext = {
  schema_version: "1.0";
  captured_at: string;
  route: EviRoute;
  org_id?: string;
  project_id: string;
  focus?: EviEntityRef;
  workspace?: { tab?: string; panel?: string };
  stream_id?: string;
  conversation_id?: string;
  time_range?: { from: string; to: string };
  filters?: Record<string, unknown>;
  sort?: { field: string; direction: "asc" | "desc" };
  search_query?: string;
  selection?: EviEntityRef[];
  visible_summary?: {
    trace_count?: number;
    error_rate?: number;
    avg_latency_ms?: number;
    metric_averages?: Record<string, number>;
  };
  evaluation_context?: {
    run_id?: string;
    experiment_id?: string;
    dataset_id?: string;
    dataset_kind?: "single_turn" | "multi_turn" | "benchmark";
    metric_names?: string[];
    comparison?: { run_id_a: string; run_id_b: string };
  };
  diagnostic_context?: {
    issue_id?: string;
    scan_id?: string;
  };
  rendered_hints?: {
    page_title?: string;
    primary_label?: string;
    error_preview?: string;
    selected_metric_value?: number;
  };
};

// ─── Diagnosis ────────────────────────────────────────────────────────────────

export type EviEvidenceItem = {
  id: string;
  kind: "span" | "trace" | "eval_result" | "metric_aggregate" | "comparison";
  ref: EviEntityRef;
  summary: string;
  confidence: EviConfidence;
};

export type EviDiagnosis = {
  what_happened: string;
  likely_cause: string;
  confidence: EviConfidence;
  failure_mode?: string;
  evidence: EviEvidenceItem[];
  unknowns: string[];
  recommended_next_steps: string[];
};

export type EviChatMessage = {
  role: "user" | "assistant";
  content: string;
  diagnosis?: EviDiagnosis;
  steps?: EviAgentStep[];
  created_at: string;
};

export type EviAgentStep =
  | { type: "thought"; content: string }
  | { type: "tool_call"; name: string; arguments?: Record<string, unknown> }
  | { type: "tool_result"; name: string; summary: string; ok: boolean }
  | {
      type: "chart";
      chart: EviChartSpec;
    };

export type EviChartSpec = {
  kind: "scatter" | "bar";
  title: string;
  xLabel: string;
  yLabel: string;
  points: Array<{
    x: number;
    y: number;
    label?: string;
    color?: string;
  }>;
};

export type EviNavLink = {
  label: string;
  href: string;
};

export type EviChatResponse = {
  conversation_id: string;
  message: EviChatMessage;
  nav_links: EviNavLink[];
  resolved_focus?: EviEntityRef;
  mode: "llm" | "heuristic";
  model?: string;
};
