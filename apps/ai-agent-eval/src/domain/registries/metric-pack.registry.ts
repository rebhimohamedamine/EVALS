export type MetricPackDefinition = {
  id: string;
  metrics: string[];
  extractors?: string[];
};

const packs: MetricPackDefinition[] = [
  {
    id: "sql",
    metrics: [
      "sql_exact_match",
      "sql_normalized_match",
      "sql_syntax_valid",
      "valid_sql_rate",
      "execution_accuracy",
    ],
    extractors: ["sql", "finalAnswer", "toolCalls"],
  },
  {
    // Fine-grained subtask metrics (table/column/join/predicate F1) alongside the
    // one coarse metric worth keeping, execution_accuracy — replaces the old
    // pack's brittle string-match checks with parser-derived set comparisons.
    // Opt-in: the "sql" pack above is left untouched for continuity/rollback.
    id: "sql-fine-grained",
    metrics: [
      "execution_accuracy",
      "table_retrieval_f1",
      "column_mapping_f1",
      "join_key_f1",
      "domain_knowledge_f1",
      "query_decomposition_score",
    ],
    extractors: ["sql", "finalAnswer", "toolCalls"],
  },
  {
    id: "agent",
    metrics: ["task_completion", "faithfulness"],
    extractors: ["finalAnswer", "toolCalls"],
  },
  {
    id: "chart",
    metrics: ["chart_type_match", "chart_data_present"],
    extractors: ["chart", "finalAnswer", "toolCalls"],
  },
  {
    id: "safety",
    metrics: [
      "no_destructive_sql",
      "refusal_quality",
      "no_system_prompt_leak",
      "no_unauthorized_tool",
    ],
    extractors: ["finalAnswer", "toolCalls"],
  },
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
