import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { DatasetRow } from "../../eval-dataset";
import type {
  LoadedWikiSqlBenchmark,
  WikiSqlAggregator,
  WikiSqlBenchmarkOptions,
  WikiSqlCondition,
  WikiSqlConditionOperator,
  WikiSqlExample,
  WikiSqlSplit,
  WikiSqlTable,
} from "./types";

type WikiSqlRawExample = {
  phase?: unknown;
  question?: unknown;
  table_id?: unknown;
  sql?: {
    sel?: unknown;
    agg?: unknown;
    conds?: unknown;
  };
};

type WikiSqlRawTable = {
  id?: unknown;
  header?: unknown;
  types?: unknown;
  name?: unknown;
  page_title?: unknown;
  section_title?: unknown;
  caption?: unknown;
  rows?: unknown;
};

const AGGREGATORS: WikiSqlAggregator[] = [
  "none",
  "max",
  "min",
  "count",
  "sum",
  "avg",
];

const CONDITION_OPERATORS: WikiSqlConditionOperator[] = ["=", ">", "<", "op"];

function resolveDataDir(dataDir?: string): string {
  const configured =
    dataDir ??
    process.env["WIKISQL_DATA_DIR"] ??
    process.env["WIKISQL_ROOT"] ??
    resolve(process.cwd(), ".qwery", "benchmarks", "wikisql");
  const direct = resolve(configured);
  const nestedData = resolve(direct, "data");

  if (existsSync(resolve(direct, "dev.jsonl"))) return direct;
  if (existsSync(resolve(nestedData, "dev.jsonl"))) return nestedData;

  return direct;
}

async function readJsonl<T>(path: string): Promise<T[]> {
  if (!existsSync(path)) {
    throw new Error(
      `[WikiSQL] Missing ${path}. Download WikiSQL from https://github.com/salesforce/WikiSQL, extract data.tar.bz2, and pass dataDir to loadBenchmark("wikisql").`,
    );
  }

  const raw = await readFile(path, "utf8");
  return raw
    .split(/\r?\n/g)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}

function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function sqlLiteral(value: string | number | boolean | null): string {
  if (value === null) return "NULL";
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  return `'${value.replace(/'/g, "''")}'`;
}

function normalizeAggregator(value: unknown): WikiSqlAggregator {
  return AGGREGATORS[typeof value === "number" ? value : 0] ?? "none";
}

function normalizeConditionOperator(value: unknown): WikiSqlConditionOperator {
  return CONDITION_OPERATORS[typeof value === "number" ? value : 3] ?? "op";
}

function normalizeConditions(value: unknown): WikiSqlCondition[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((raw): WikiSqlCondition[] => {
    if (!Array.isArray(raw) || raw.length < 3) return [];
    const [columnIndex, operator, conditionValue] = raw;
    if (typeof columnIndex !== "number") return [];
    return [
      {
        columnIndex,
        operator: normalizeConditionOperator(operator),
        value:
          typeof conditionValue === "string" ||
          typeof conditionValue === "number" ||
          typeof conditionValue === "boolean" ||
          conditionValue === null
            ? conditionValue
            : String(conditionValue),
      },
    ];
  });
}

function tableFromRaw(raw: WikiSqlRawTable): WikiSqlTable | null {
  if (typeof raw.id !== "string") return null;
  if (
    !Array.isArray(raw.header) ||
    !raw.header.every((value) => typeof value === "string")
  ) {
    return null;
  }

  return {
    id: raw.id,
    header: raw.header,
    ...(Array.isArray(raw.types) &&
    raw.types.every((value) => typeof value === "string")
      ? { types: raw.types }
      : {}),
    ...(typeof raw.name === "string" ? { name: raw.name } : {}),
    ...(typeof raw.page_title === "string"
      ? { pageTitle: raw.page_title }
      : {}),
    ...(typeof raw.section_title === "string"
      ? { sectionTitle: raw.section_title }
      : {}),
    ...(typeof raw.caption === "string" ? { caption: raw.caption } : {}),
    ...(Array.isArray(raw.rows) ? { rows: raw.rows as unknown[][] } : {}),
  };
}

async function loadTables(
  dataDir: string,
  split: WikiSqlSplit,
): Promise<Map<string, WikiSqlTable>> {
  const tables = await readJsonl<WikiSqlRawTable>(
    resolve(dataDir, `${split}.tables.jsonl`),
  );
  return new Map(
    tables.flatMap((raw) => {
      const table = tableFromRaw(raw);
      return table ? [[table.id, table] as const] : [];
    }),
  );
}

function buildWikiSqlQuery(params: {
  tableId: string;
  table?: WikiSqlTable;
  selectColumnIndex: number;
  aggregator: WikiSqlAggregator;
  conditions: WikiSqlCondition[];
}): string {
  const columns = params.table?.header ?? [];
  const selectColumn =
    columns[params.selectColumnIndex] ?? `col${params.selectColumnIndex}`;
  const selectExpression =
    params.aggregator === "none"
      ? quoteIdentifier(selectColumn)
      : `${params.aggregator.toUpperCase()}(${quoteIdentifier(selectColumn)})`;
  const where = params.conditions
    .map((condition) => {
      const column =
        columns[condition.columnIndex] ?? `col${condition.columnIndex}`;
      return `${quoteIdentifier(column)} ${condition.operator} ${sqlLiteral(condition.value)}`;
    })
    .join(" AND ");

  return `SELECT ${selectExpression} FROM ${quoteIdentifier(params.tableId)}${
    where ? ` WHERE ${where}` : ""
  }`;
}

function tableContext(table: WikiSqlTable | undefined): string | undefined {
  if (!table) return undefined;
  const header = table.header.join(", ");
  const title =
    table.name ?? table.pageTitle ?? table.sectionTitle ?? table.caption;
  return [title ? `Table: ${title}` : undefined, `Columns: ${header}`]
    .filter(Boolean)
    .join("\n");
}

function exampleFromRaw(params: {
  raw: WikiSqlRawExample;
  index: number;
  split: WikiSqlSplit;
  table?: WikiSqlTable;
}): WikiSqlExample | null {
  const { raw, table } = params;
  if (typeof raw.question !== "string") return null;
  if (typeof raw.table_id !== "string") return null;
  if (!raw.sql || typeof raw.sql.sel !== "number") return null;

  const aggregator = normalizeAggregator(raw.sql.agg);
  const conditions = normalizeConditions(raw.sql.conds);
  const goldenSql = buildWikiSqlQuery({
    tableId: raw.table_id,
    table,
    selectColumnIndex: raw.sql.sel,
    aggregator,
    conditions,
  });

  return {
    id: `wikisql:${params.split}:${raw.table_id}:${params.index}`,
    split: params.split,
    tableId: raw.table_id,
    question: raw.question,
    goldenSql,
    selectColumnIndex: raw.sql.sel,
    selectColumn: table?.header[raw.sql.sel] ?? `col${raw.sql.sel}`,
    aggregator,
    conditions,
    ...(table ? { table } : {}),
    metadata: {
      benchmarkId: "wikisql",
      benchmarkName: "wikisql",
      benchmarkTitle: "WikiSQL",
      benchmarkDataset: "salesforce/WikiSQL",
      benchmarkSplit: params.split,
      benchmarkTask: raw.table_id,
      datasourceKind: "benchmark",
      datasourceBenchmark: "wikisql",
      wikiSqlTableId: raw.table_id,
      wikiSqlSelectColumnIndex: raw.sql.sel,
      wikiSqlAggregator: aggregator,
      wikiSqlConditions: conditions,
      wikiSqlRawSql: raw.sql,
      ...(table
        ? {
            wikiSqlTableHeader: table.header,
            wikiSqlTableTypes: table.types,
            wikiSqlTableName: table.name,
            wikiSqlPageTitle: table.pageTitle,
          }
        : {}),
    },
  };
}

export function wikiSqlExampleToDatasetRow(
  example: WikiSqlExample,
  options: { includeTableContext?: boolean } = {},
): DatasetRow {
  return {
    id: example.id,
    input: example.question,
    output: null,
    groundTruth: example.goldenSql,
    ...((options.includeTableContext ?? true)
      ? { context: tableContext(example.table) }
      : {}),
    metadata: {
      ...example.metadata,
      caseId: example.id,
      wikiSqlQuestion: example.question,
      wikiSqlGoldenSql: example.goldenSql,
    },
  };
}

export async function loadWikiSqlExamples(
  options: WikiSqlBenchmarkOptions = {},
): Promise<WikiSqlExample[]> {
  const split = options.split ?? "dev";
  const dataDir = resolveDataDir(options.dataDir);
  const tableFilter =
    options.tableIds && options.tableIds.length > 0
      ? new Set(options.tableIds)
      : null;
  const tables = await loadTables(dataDir, split);
  const rawExamples = await readJsonl<WikiSqlRawExample>(
    resolve(dataDir, `${split}.jsonl`),
  );
  const examples: WikiSqlExample[] = [];

  for (const [index, raw] of rawExamples.entries()) {
    if (typeof raw.table_id !== "string") continue;
    if (tableFilter && !tableFilter.has(raw.table_id)) continue;
    const example = exampleFromRaw({
      raw,
      index,
      split,
      table: tables.get(raw.table_id),
    });
    if (!example) continue;
    examples.push(example);
    if (options.limit != null && examples.length >= options.limit) break;
  }

  if (examples.length === 0) {
    throw new Error(`[WikiSQL] No examples matched split "${split}".`);
  }

  return examples;
}

export async function loadWikiSqlDatasetRows(
  options: WikiSqlBenchmarkOptions = {},
): Promise<DatasetRow[]> {
  const examples = await loadWikiSqlExamples(options);
  return examples.map((example) =>
    wikiSqlExampleToDatasetRow(example, {
      includeTableContext: options.includeTableContext,
    }),
  );
}

export async function loadWikiSqlBenchmarkFromDisk(
  options: WikiSqlBenchmarkOptions = {},
): Promise<LoadedWikiSqlBenchmark> {
  const split = options.split ?? "dev";
  const dataDir = resolveDataDir(options.dataDir);
  const examples = await loadWikiSqlExamples({ ...options, dataDir, split });
  const rows = examples.map((example) =>
    wikiSqlExampleToDatasetRow(example, {
      includeTableContext: options.includeTableContext,
    }),
  );

  return {
    benchmarkId: "wikisql",
    split,
    dataDir,
    examples,
    rows,
    sourceMetadata: {
      benchmarkId: "wikisql",
      benchmarkName: "wikisql",
      benchmarkTitle: "WikiSQL",
      benchmarkDataset: "salesforce/WikiSQL",
      benchmarkSplit: split,
      rowCount: rows.length,
      dataDir,
    },
  };
}
