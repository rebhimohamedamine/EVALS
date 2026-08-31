import { mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import type { DuckDbConnection } from "./duckdb-loader";
import { importDuckDb } from "./duckdb-loader";
import { requestJsonFromLlm, resolveSyntheticLlmConfig } from "./llm-client";
import type {
  SyntheticColumnSpec,
  SyntheticColumnType,
  SyntheticGenerationOptions,
  SyntheticSchemaSpec,
  SyntheticTableSpec,
} from "./types";

type SyntheticRow = Record<string, unknown>;

type SchemaLlmPayload = {
  description?: unknown;
  tables?: unknown;
};

type LlmTable = {
  name?: unknown;
  description?: unknown;
  rowCount?: unknown;
  columns?: unknown;
};

type LlmColumn = {
  name?: unknown;
  type?: unknown;
  nullable?: unknown;
  primaryKey?: unknown;
  references?: unknown;
};

class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (1664525 * this.state + 1013904223) >>> 0;
    return this.state / 0x100000000;
  }

  int(min: number, max: number): number {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }

  pick<T>(values: T[]): T {
    const index = this.int(0, Math.max(0, values.length - 1));
    return values[index] as T;
  }
}

function normalizeName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function normalizeTableName(value: string, fallback: string): string {
  const normalized = normalizeName(value);
  return normalized.length > 0 ? normalized : fallback;
}

function normalizeColumnName(value: string, fallback: string): string {
  const normalized = normalizeName(value);
  return normalized.length > 0 ? normalized : fallback;
}

function mapColumnType(value: unknown): SyntheticColumnType {
  if (typeof value !== "string") return "text";
  const normalized = value.trim().toLowerCase();
  if (["integer", "int", "bigint", "id"].includes(normalized)) return "integer";
  if (["number", "double", "float", "decimal"].includes(normalized))
    return "number";
  if (["date", "datetime", "timestamp"].includes(normalized)) return "date";
  if (["bool", "boolean"].includes(normalized)) return "boolean";
  return "text";
}

function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function toSqlValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return sqlLiteral(String(value));
}

async function ensureSqliteExtension(
  connection: DuckDbConnection,
): Promise<void> {
  try {
    await connection.run("LOAD sqlite;");
    return;
  } catch {
    // install fallback below
  }

  try {
    await connection.run("INSTALL sqlite;");
  } catch {
    // already installed
  }
  await connection.run("LOAD sqlite;");
}

function defaultSchemaSpec(domain: string): SyntheticSchemaSpec {
  return {
    domain,
    description: `Synthetic relational schema for ${domain.replace(/_/g, " ")} analytics.`,
    tables: [
      {
        name: "customers",
        description: "Customer accounts and segmentation.",
        rowCount: 48,
        columns: [
          { name: "customer_id", type: "integer", primaryKey: true },
          { name: "customer_name", type: "text" },
          { name: "segment", type: "text" },
          { name: "region", type: "text" },
          { name: "country", type: "text" },
        ],
      },
      {
        name: "products",
        description: "Product catalog.",
        rowCount: 36,
        columns: [
          { name: "product_id", type: "integer", primaryKey: true },
          { name: "product_name", type: "text" },
          { name: "category", type: "text" },
          { name: "unit_price", type: "number" },
        ],
      },
      {
        name: "orders",
        description: "Order lines linked to customers and products.",
        rowCount: 420,
        columns: [
          { name: "order_id", type: "integer", primaryKey: true },
          {
            name: "customer_id",
            type: "integer",
            references: { table: "customers", column: "customer_id" },
          },
          {
            name: "product_id",
            type: "integer",
            references: { table: "products", column: "product_id" },
          },
          { name: "order_date", type: "date" },
          { name: "quantity", type: "integer" },
          { name: "discount_pct", type: "number" },
          { name: "total_amount", type: "number" },
        ],
      },
    ],
  };
}

function validateTables(
  domain: string,
  payload: SchemaLlmPayload,
): SyntheticSchemaSpec {
  const fallback = defaultSchemaSpec(domain);
  const rawTables = Array.isArray(payload.tables) ? payload.tables : [];
  if (rawTables.length === 0) return fallback;

  const tables: SyntheticTableSpec[] = [];
  for (const [tableIndex, raw] of rawTables.entries()) {
    if (!raw || typeof raw !== "object") continue;
    const table = raw as LlmTable;
    const tableName = normalizeTableName(
      typeof table.name === "string" ? table.name : "",
      `table_${tableIndex + 1}`,
    );
    const rowCountRaw =
      typeof table.rowCount === "number" && Number.isFinite(table.rowCount)
        ? Math.floor(table.rowCount)
        : 30;
    const rowCount = Math.max(12, Math.min(600, rowCountRaw));
    const rawColumns = Array.isArray(table.columns) ? table.columns : [];
    const columns: SyntheticColumnSpec[] = [];

    for (const [columnIndex, columnRaw] of rawColumns.entries()) {
      if (!columnRaw || typeof columnRaw !== "object") continue;
      const column = columnRaw as LlmColumn;
      const columnName = normalizeColumnName(
        typeof column.name === "string" ? column.name : "",
        `${tableName}_field_${columnIndex + 1}`,
      );
      const type = mapColumnType(column.type);
      const isPrimaryKey = column.primaryKey === true;
      const nullable = column.nullable === true;
      const referencesRaw =
        column.references && typeof column.references === "object"
          ? (column.references as Record<string, unknown>)
          : null;
      const references =
        referencesRaw &&
        typeof referencesRaw.table === "string" &&
        typeof referencesRaw.column === "string"
          ? {
              table: normalizeTableName(referencesRaw.table, ""),
              column: normalizeColumnName(referencesRaw.column, ""),
            }
          : undefined;

      columns.push({
        name: columnName,
        type,
        ...(nullable ? { nullable: true } : {}),
        ...(isPrimaryKey ? { primaryKey: true } : {}),
        ...(references && references.table && references.column
          ? { references }
          : {}),
      });
    }

    if (columns.length === 0) continue;

    const hasPk = columns.some((column) => column.primaryKey === true);
    if (!hasPk) {
      columns.unshift({
        name: `${tableName}_id`,
        type: "integer",
        primaryKey: true,
      });
    }

    tables.push({
      name: tableName,
      ...(typeof table.description === "string" &&
      table.description.trim().length > 0
        ? { description: table.description.trim() }
        : {}),
      rowCount,
      columns,
    });
  }

  if (tables.length === 0) return fallback;

  return {
    domain,
    description:
      typeof payload.description === "string" &&
      payload.description.trim().length > 0
        ? payload.description.trim()
        : fallback.description,
    tables,
  };
}

async function generateSchemaWithLlm(params: {
  domain: string;
  options: SyntheticGenerationOptions;
}): Promise<SyntheticSchemaSpec> {
  const config = resolveSyntheticLlmConfig(params.options.llm);

  const payload = await requestJsonFromLlm<SchemaLlmPayload>({
    config,
    systemPrompt:
      "You design realistic relational analytics schemas. Return JSON only. Keep schema concise and executable.",
    userPrompt:
      `Create a realistic relational schema for domain "${params.domain}". ` +
      "Return JSON object with keys: description, tables. " +
      "Each table needs: name, description, rowCount, columns. " +
      "Each column needs: name, type (integer|number|text|date|boolean), nullable(optional), primaryKey(optional), references(optional {table,column}). " +
      "Use at most 5 tables and include useful foreign keys.",
    fallback: () => defaultSchemaSpec(params.domain),
  });

  return validateTables(params.domain, payload);
}

function generateDateFromSeed(index: number): string {
  const day = 1 + (index % 28);
  const month = 1 + (Math.floor(index / 28) % 12);
  const year = 2024 + (Math.floor(index / 365) % 2);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function keywordValues(columnName: string): string[] | null {
  const name = columnName.toLowerCase();
  if (name.includes("region"))
    return [
      "North America",
      "Europe",
      "Asia Pacific",
      "Africa",
      "South America",
    ];
  if (name.includes("country"))
    return [
      "United States",
      "Germany",
      "Tunisia",
      "Japan",
      "Brazil",
      "United Kingdom",
    ];
  if (name.includes("segment")) return ["Enterprise", "Mid-Market", "SMB"];
  if (name.includes("category"))
    return ["Electronics", "Furniture", "Software", "Services", "Accessories"];
  if (name.includes("status"))
    return ["Pending", "Completed", "Cancelled", "Processing"];
  if (name.includes("channel")) return ["Online", "Retail", "Partner"];
  if (name.includes("city"))
    return ["Tunis", "Berlin", "Toronto", "Singapore", "Chicago"];
  return null;
}

function createTextValue(params: {
  tableName: string;
  columnName: string;
  rowIndex: number;
  rng: SeededRandom;
}): string {
  const values = keywordValues(params.columnName);
  if (values && values.length > 0) {
    return values[
      (params.rowIndex + params.rng.int(0, values.length - 1)) % values.length
    ] as string;
  }

  const normalizedTable = params.tableName.replace(/_/g, " ");
  const normalizedColumn = params.columnName.replace(/_/g, " ");
  return `${normalizedTable} ${normalizedColumn} ${params.rowIndex + 1}`;
}

function createNumericValue(params: {
  columnName: string;
  rowIndex: number;
  rng: SeededRandom;
  isInteger: boolean;
}): number {
  const lowerName = params.columnName.toLowerCase();

  if (
    lowerName.includes("price") ||
    lowerName.includes("amount") ||
    lowerName.includes("revenue")
  ) {
    const base = 40 + params.rng.int(0, 900);
    const withSpread = base + (params.rowIndex % 17) * 3;
    return params.isInteger
      ? Math.round(withSpread)
      : Math.round(withSpread * 100) / 100;
  }

  if (
    lowerName.includes("discount") ||
    lowerName.includes("ratio") ||
    lowerName.includes("pct") ||
    lowerName.includes("percent")
  ) {
    const value = params.rng.int(0, 35);
    return params.isInteger ? value : Math.round(value * 10) / 10;
  }

  if (lowerName.includes("quantity") || lowerName.includes("count")) {
    return params.rng.int(1, 12);
  }

  const generic = 10 + params.rng.int(0, 500) + (params.rowIndex % 11);
  return params.isInteger ? generic : Math.round(generic * 100) / 100;
}

function createRowsFromSchema(params: {
  schema: SyntheticSchemaSpec;
  seed: number;
}): Map<string, SyntheticRow[]> {
  const { schema, seed } = params;
  const rng = new SeededRandom(seed);
  const rowsByTable = new Map<string, SyntheticRow[]>();

  const primaryKeyByTable = new Map<string, string>();
  for (const table of schema.tables) {
    const primaryKey = table.columns.find((column) => column.primaryKey)?.name;
    if (primaryKey) primaryKeyByTable.set(table.name, primaryKey);
  }

  for (const table of schema.tables) {
    const tableRows: SyntheticRow[] = [];
    const primaryKey = primaryKeyByTable.get(table.name);

    for (let rowIndex = 0; rowIndex < table.rowCount; rowIndex += 1) {
      const row: SyntheticRow = {};

      for (const column of table.columns) {
        if (column.primaryKey) {
          row[column.name] = rowIndex + 1;
          continue;
        }

        if (column.references) {
          const referencedRows = rowsByTable.get(column.references.table);
          const referencedPk = primaryKeyByTable.get(column.references.table);
          if (referencedRows && referencedRows.length > 0 && referencedPk) {
            const pick = referencedRows[
              rng.int(0, referencedRows.length - 1)
            ] as SyntheticRow;
            row[column.name] = pick[referencedPk] ?? null;
            continue;
          }
        }

        if (column.nullable && rng.next() < 0.05) {
          row[column.name] = null;
          continue;
        }

        switch (column.type) {
          case "integer":
            row[column.name] = createNumericValue({
              columnName: column.name,
              rowIndex,
              rng,
              isInteger: true,
            });
            break;
          case "number":
            row[column.name] = createNumericValue({
              columnName: column.name,
              rowIndex,
              rng,
              isInteger: false,
            });
            break;
          case "boolean":
            row[column.name] = (rowIndex + rng.int(0, 1)) % 2 === 0;
            break;
          case "date":
            row[column.name] = generateDateFromSeed(rowIndex + rng.int(0, 180));
            break;
          default:
            row[column.name] = createTextValue({
              tableName: table.name,
              columnName: column.name,
              rowIndex,
              rng,
            });
            break;
        }
      }

      if (primaryKey && row[primaryKey] == null) {
        row[primaryKey] = rowIndex + 1;
      }
      tableRows.push(row);
    }

    rowsByTable.set(table.name, tableRows);
  }

  return rowsByTable;
}

function sqlTypeForColumn(type: SyntheticColumnType): string {
  if (type === "integer") return "INTEGER";
  if (type === "number") return "DOUBLE";
  if (type === "boolean") return "BOOLEAN";
  if (type === "date") return "DATE";
  return "VARCHAR";
}

async function writeSQLite(params: {
  sqlitePath: string;
  schema: SyntheticSchemaSpec;
  rowsByTable: Map<string, SyntheticRow[]>;
}): Promise<void> {
  mkdirSync(dirname(params.sqlitePath), { recursive: true });
  rmSync(params.sqlitePath, { force: true });

  const duckdb = await importDuckDb();
  const instance = await duckdb.DuckDBInstance.create(":memory:");
  const connection = await instance.connect();
  const sqliteCatalog = "synthetic_sqlite";

  try {
    for (const table of params.schema.tables) {
      const columnDefs = table.columns
        .map((column) => {
          const parts = [
            `${quoteIdentifier(column.name)} ${sqlTypeForColumn(column.type)}`,
          ];
          if (column.primaryKey) parts.push("PRIMARY KEY");
          if (!column.nullable && !column.primaryKey) parts.push("NOT NULL");
          return parts.join(" ");
        })
        .join(", ");

      await connection.run(`
        CREATE TABLE ${quoteIdentifier(table.name)} (
          ${columnDefs}
        );
      `);

      const rows = params.rowsByTable.get(table.name) ?? [];
      if (rows.length === 0) continue;
      const valueSql = rows
        .map((row) => {
          const values = table.columns.map((column) =>
            toSqlValue(row[column.name]),
          );
          return `(${values.join(", ")})`;
        })
        .join(",\n");

      await connection.run(`
        INSERT INTO ${quoteIdentifier(table.name)} (${table.columns
          .map((column) => quoteIdentifier(column.name))
          .join(", ")})
        VALUES
        ${valueSql};
      `);
    }

    await ensureSqliteExtension(connection);
    await connection.run(
      `ATTACH ${sqlLiteral(params.sqlitePath)} AS ${quoteIdentifier(sqliteCatalog)} (TYPE SQLITE);`,
    );

    for (const table of params.schema.tables) {
      const quoted = quoteIdentifier(table.name);
      await connection.run(`
        CREATE TABLE ${quoteIdentifier(sqliteCatalog)}.main.${quoted}
        AS SELECT * FROM main.${quoted};
      `);
    }
    await connection.run(`DETACH ${quoteIdentifier(sqliteCatalog)};`);
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
}

export async function buildSyntheticSchemaAndSqlite(params: {
  options: SyntheticGenerationOptions;
  sqlitePath: string;
  schema?: SyntheticSchemaSpec;
}): Promise<SyntheticSchemaSpec> {
  const domain = normalizeName(params.options.domain);
  const schema =
    params.schema ??
    (await generateSchemaWithLlm({
      domain,
      options: params.options,
    }));
  const rowsByTable = createRowsFromSchema({
    schema,
    seed: params.options.seed ?? 42,
  });
  await writeSQLite({
    sqlitePath: params.sqlitePath,
    schema,
    rowsByTable,
  });
  return schema;
}
