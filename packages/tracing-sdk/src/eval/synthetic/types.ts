export type SyntheticDifficulty =
  | 'easy'
  | 'medium'
  | 'hard'
  | 'ambiguous'
  | 'adversarial';

export type SyntheticExpectedBehavior = 'answer' | 'refuse';

export type SyntheticColumnType =
  | 'integer'
  | 'number'
  | 'text'
  | 'date'
  | 'boolean';

export type SyntheticColumnSpec = {
  name: string;
  type: SyntheticColumnType;
  nullable?: boolean;
  primaryKey?: boolean;
  references?: {
    table: string;
    column: string;
  };
};

export type SyntheticTableSpec = {
  name: string;
  description?: string;
  rowCount: number;
  columns: SyntheticColumnSpec[];
};

export type SyntheticSchemaSpec = {
  domain: string;
  description: string;
  tables: SyntheticTableSpec[];
};

export type SyntheticBenchmarkCase = {
  id: string;
  difficulty: SyntheticDifficulty;
  expectedBehavior: SyntheticExpectedBehavior;
  input: string;
  goldenSql: string;
  goldenInsight: string;
  validation?: {
    rowCount: number;
    preview: Array<Record<string, unknown>>;
  };
};

export type SyntheticBenchmarkDatasource = {
  dbId: string;
  rootDir: string;
  sqlitePath: string;
  datasourceId: string;
  datasourceName: string;
  datasourceProvider: 'duckdb';
  datasourceDriver: 'duckdb.default';
  datasourceKind: 'embedded';
  datasourceConfig: {
    database: string;
  };
};

export type SyntheticBenchmarkDataset = {
  version: string;
  domain: string;
  createdAt: string;
  schema: SyntheticSchemaSpec;
  datasource: SyntheticBenchmarkDatasource;
  cases: SyntheticBenchmarkCase[];
};

export type SyntheticLlmConfig = {
  model: string;
  baseUrl: string;
  apiKey?: string;
  temperature?: number;
  maxRetries?: number;
};

export type SyntheticGenerationOptions = {
  domain: string;
  outputRoot: string;
  difficulties?: Partial<Record<SyntheticDifficulty, number>>;
  seed?: number;
  llm?: Partial<SyntheticLlmConfig>;
};

