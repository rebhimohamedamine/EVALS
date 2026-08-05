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
    id: "sql_execution_valid",
    name: "sql_execution_valid",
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
    id: "predicate_f1",
    name: "predicate_f1",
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
