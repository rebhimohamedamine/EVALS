import type { EvaluationMetricsConfig } from "../evaluation";

export type MetricPackDefinition = {
  id: string;
  metrics: string[];
  metricConfig: Partial<EvaluationMetricsConfig>;
  extractors?: string[];
};

function definePack(
  id: string,
  metricConfig: Partial<EvaluationMetricsConfig>,
  extractors?: string[],
): MetricPackDefinition {
  return {
    id,
    metricConfig,
    metrics: [
      ...(metricConfig.sql ?? []),
      ...(metricConfig.chart ?? []),
      ...(metricConfig.tool ?? []),
      ...(metricConfig.overall ?? []),
      ...(metricConfig.span ?? []),
      ...(metricConfig.trace ?? []),
      ...(metricConfig.session ?? []),
    ],
    ...(extractors ? { extractors } : {}),
  };
}

const packs: MetricPackDefinition[] = [
  definePack(
    "sql",
    {
      sql: [
        "sql_exact_match",
        "sql_normalized_match",
        "sql_syntax_valid",
        "sql_execution_valid",
        "execution_accuracy",
      ],
    },
    ["sql", "finalAnswer", "toolCalls"],
  ),
  definePack(
    "sql-fine-grained",
    {
      sql: [
        "execution_accuracy",
        "table_retrieval_f1",
        "column_mapping_f1",
        "join_key_f1",
        "predicate_f1",
        "query_decomposition_score",
      ],
    },
    ["sql", "finalAnswer", "toolCalls"],
  ),
  definePack(
    "sql-execution",
    { sql: ["sql_exact_match", "execution_accuracy"] },
    ["sql", "finalAnswer"],
  ),
  definePack(
    "sql-text-match",
    { sql: ["sql_exact_match", "sql_normalized_match"] },
    ["sql", "finalAnswer"],
  ),
  definePack(
    "bird",
    {
      sql: ["execution_accuracy"],
      trace: [
        "bird_execution_accuracy",
        "bird_valid_efficiency_score",
        "bird_soft_f1",
        "bird_success_rate",
      ],
    },
    ["sql", "finalAnswer"],
  ),
  definePack("exact-match", { overall: ["exact_match"] }, ["finalAnswer"]),
  definePack(
    "agent",
    {
      span: ["faithfulness"],
      trace: ["goal_completion"],
    },
    ["finalAnswer", "toolCalls"],
  ),
  definePack(
    "chart",
    { chart: ["chart_type_match", "chart_data_present"] },
    ["chart", "finalAnswer", "toolCalls"],
  ),
];

export class MetricPackRegistry {
  private static readonly items = new Map(
    packs.map((pack) => [pack.id, pack]),
  );

  static get(id: string): MetricPackDefinition | undefined {
    return this.items.get(id);
  }

  static list(): MetricPackDefinition[] {
    return [...this.items.values()];
  }
}
