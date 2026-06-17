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
