import type { DatasetRow } from "../../eval-dataset";

export type WikiSqlSplit = "train" | "dev" | "test";

export type WikiSqlAggregator =
  | "none"
  | "max"
  | "min"
  | "count"
  | "sum"
  | "avg";

export type WikiSqlConditionOperator = "=" | ">" | "<" | "op";

export type WikiSqlCondition = {
  columnIndex: number;
  operator: WikiSqlConditionOperator;
  value: string | number | boolean | null;
};

export type WikiSqlExample = {
  id: string;
  split: WikiSqlSplit;
  tableId: string;
  question: string;
  goldenSql: string;
  selectColumnIndex: number;
  selectColumn: string;
  aggregator: WikiSqlAggregator;
  conditions: WikiSqlCondition[];
  table?: WikiSqlTable;
  metadata: Record<string, unknown>;
};

export type WikiSqlTable = {
  id: string;
  header: string[];
  types?: string[];
  name?: string;
  pageTitle?: string;
  sectionTitle?: string;
  caption?: string;
  rows?: unknown[][];
};

export type WikiSqlBenchmarkOptions = {
  /**
   * Path to either the extracted WikiSQL repo root or its `data` directory.
   * Defaults to WIKISQL_DATA_DIR, then WIKISQL_ROOT, then `.qwery/benchmarks/wikisql`.
   */
  dataDir?: string;
  split?: WikiSqlSplit;
  limit?: number;
  tableIds?: string[];
  includeTableContext?: boolean;
};

export type LoadedWikiSqlBenchmark = {
  benchmarkId: "wikisql";
  split: WikiSqlSplit;
  dataDir: string;
  examples: WikiSqlExample[];
  rows: DatasetRow[];
  sourceMetadata: Record<string, unknown>;
};
