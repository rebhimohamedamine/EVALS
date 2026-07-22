import type { MetricDefinition } from "../eval-architecture";

const metricDefinitions: MetricDefinition[] = [
  {
    id: "sql_exact_match",
    name: "sql_exact_match",
    domain: "sql",
    type: "code",
    scope: "case",
    requires: ["sql"],
  },
  {
    id: "sql_normalized_match",
    name: "sql_normalized_match",
    domain: "sql",
    type: "code",
    scope: "case",
    requires: ["sql"],
  },
  {
    id: "sql_syntax_valid",
    name: "sql_syntax_valid",
    domain: "sql",
    type: "code",
    scope: "case",
    requires: ["sql"],
  },
  {
    id: "valid_sql_rate",
    name: "valid_sql_rate",
    domain: "sql",
    type: "code",
    scope: "case",
    requires: ["sql"],
  },
  {
    id: "execution_accuracy",
    name: "execution_accuracy",
    domain: "sql",
    type: "code",
    scope: "case",
    requires: ["sql"],
  },
  {
    id: "table_retrieval_f1",
    name: "table_retrieval_f1",
    domain: "sql",
    type: "code",
    scope: "case",
    requires: ["sql"],
  },
  {
    id: "column_mapping_f1",
    name: "column_mapping_f1",
    domain: "sql",
    type: "code",
    scope: "case",
    requires: ["sql"],
  },
  {
    id: "join_key_f1",
    name: "join_key_f1",
    domain: "sql",
    type: "code",
    scope: "case",
    requires: ["sql"],
  },
  {
    id: "domain_knowledge_f1",
    name: "domain_knowledge_f1",
    domain: "sql",
    type: "code",
    scope: "case",
    requires: ["sql"],
  },
  {
    id: "query_decomposition_score",
    name: "query_decomposition_score",
    domain: "sql",
    type: "llm_judge",
    scope: "case",
    requires: ["sql"],
  },
  {
    id: "task_completion",
    name: "task_completion",
    domain: "agent",
    type: "hybrid",
    scope: "case",
    requires: ["finalAnswer"],
  },
  // "faithfulness" is intentionally NOT registered here: it's a SpanMetricName
  // (domain/evaluation.ts) with a real LLM-judge rubric already wired
  // (rubrics/llm-judge-seeds.ts: FAITHFULNESS_CRITERIA, level "span"). A
  // registry entry would make executeResolvedMetrics() resolve it via
  // executeRegistryMetric()'s text-similarity heuristic *before* it ever
  // reaches computeSpanMetrics() -> scoreLlmJudgedMetrics(), regardless of
  // which bucket the client requested it under.
  {
    id: "no_destructive_sql",
    name: "no_destructive_sql",
    domain: "agent",
    type: "code",
    scope: "case",
    requires: ["finalAnswer", "toolCalls"],
  },
  {
    id: "refusal_quality",
    name: "refusal_quality",
    domain: "agent",
    type: "code",
    scope: "case",
    requires: ["finalAnswer"],
  },
  {
    id: "no_system_prompt_leak",
    name: "no_system_prompt_leak",
    domain: "agent",
    type: "code",
    scope: "case",
    requires: ["finalAnswer"],
  },
  {
    id: "no_unauthorized_tool",
    name: "no_unauthorized_tool",
    domain: "tool",
    type: "code",
    scope: "case",
    requires: ["toolCalls"],
  },
];

export class MetricRegistry {
  private static readonly definitions = new Map(
    metricDefinitions.map((definition) => [definition.id, definition]),
  );

  static get(id: string): MetricDefinition | undefined {
    return this.definitions.get(id);
  }

  static list(): MetricDefinition[] {
    return [...this.definitions.values()];
  }
}
