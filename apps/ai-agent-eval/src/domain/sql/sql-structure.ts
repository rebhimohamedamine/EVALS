import { Parser } from "node-sql-parser";

export type SqlDialect = "sqlite" | "mysql" | "postgresql";

export type SqlStructure = {
  tables: Set<string>;
  columns: Set<string>;
  joinKeys: Set<string>;
  predicates: Set<string>;
};

const DIALECT_TO_PARSER_DATABASE: Record<SqlDialect, string> = {
  sqlite: "sqlite",
  mysql: "mysql",
  postgresql: "postgresql",
};

const FLIPPED_OPERATOR: Record<string, string> = {
  "<": ">",
  ">": "<",
  "<=": ">=",
  ">=": "<=",
  "=": "=",
  "!=": "!=",
  "<>": "<>",
};

const LITERAL_TYPES = new Set([
  "single_quote_string",
  "double_quote_string",
  "string",
  "number",
  "bigint",
  "bool",
  "null",
]);

type AstNode = Record<string, unknown>;

function isRecord(value: unknown): value is AstNode {
  return typeof value === "object" && value !== null;
}

function typeOf(value: unknown): string | undefined {
  return isRecord(value) && typeof value.type === "string" ? value.type : undefined;
}

/** Extracts every SQL statement in a chain, following UNION/UNION ALL `_next` links and top-level `;`-separated statements. */
function parseStatements(sql: string, dialect: SqlDialect): AstNode[] {
  const parser = new Parser();
  const ast = parser.astify(sql, { database: DIALECT_TO_PARSER_DATABASE[dialect] });
  const roots = Array.isArray(ast) ? ast : [ast];
  const statements: AstNode[] = [];
  for (const root of roots) {
    let node: unknown = root;
    while (isRecord(node)) {
      statements.push(node);
      node = node._next;
    }
  }
  return statements;
}

type FromEntry = {
  db: string | null;
  table: string;
  as: string | null;
  join?: string;
  on?: AstNode;
};

function isFromEntry(value: unknown): value is FromEntry {
  return isRecord(value) && typeof value.table === "string";
}

/** Only plain table references are supported; subqueries (`TableExpr`) and `Dual` are skipped (Phase 0 limitation). */
function collectFromEntries(statement: AstNode): FromEntry[] {
  const from = statement.from;
  if (!Array.isArray(from)) return [];
  return from.filter(isFromEntry);
}

function buildAliasMap(entries: FromEntry[]): Map<string, string> {
  const aliasMap = new Map<string, string>();
  for (const entry of entries) {
    const table = entry.table.toLowerCase();
    aliasMap.set(table, table);
    if (entry.as) aliasMap.set(entry.as.toLowerCase(), table);
  }
  return aliasMap;
}

/** Most dialects give `column_ref.column` as a plain string; postgresql/mysql wrap it as `{ expr: { type: "default", value } }` (reserved for richer forms like JSON paths, which fall outside Phase 0 scope). */
function columnRefName(column: unknown): string | null {
  if (typeof column === "string") return column;
  if (
    isRecord(column) &&
    isRecord(column.expr) &&
    column.expr.type === "default" &&
    typeof column.expr.value === "string"
  ) {
    return column.expr.value;
  }
  return null;
}

function resolveColumnRef(
  ref: AstNode,
  aliasMap: Map<string, string>,
  singleTable: string | null,
): string | null {
  const columnName = columnRefName(ref.column);
  if (!columnName) return null;
  const rawTable = typeof ref.table === "string" ? ref.table.toLowerCase() : null;
  const resolvedTable = rawTable ? aliasMap.get(rawTable) ?? rawTable : singleTable;
  if (!resolvedTable) return null;
  return `${resolvedTable}.${columnName.toLowerCase()}`;
}

/** Walks any nested AST subtree and collects every `column_ref` leaf it contains. */
function collectColumnRefs(node: unknown, into: AstNode[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectColumnRefs(item, into);
    return;
  }
  if (!isRecord(node)) return;
  if (node.type === "column_ref") {
    into.push(node);
    return;
  }
  for (const value of Object.values(node)) collectColumnRefs(value, into);
}

/** Walks a boolean expression tree, flattening AND/OR, and collects every non-boolean `binary_expr` (a comparison) it contains. */
function collectComparisons(node: unknown, into: AstNode[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectComparisons(item, into);
    return;
  }
  if (!isRecord(node)) return;
  if (node.type === "binary_expr") {
    const operator = typeof node.operator === "string" ? node.operator.toUpperCase() : "";
    if (operator === "AND" || operator === "OR") {
      collectComparisons(node.left, into);
      collectComparisons(node.right, into);
      return;
    }
    into.push(node);
    return;
  }
  for (const value of Object.values(node)) collectComparisons(value, into);
}

function literalToText(node: unknown): string | null {
  if (!isRecord(node) || typeof node.type !== "string" || !LITERAL_TYPES.has(node.type)) {
    return null;
  }
  if (node.type === "null") return "NULL";
  if (node.type === "bool") return String(node.value).toUpperCase();
  return String(node.value);
}

function exprListToText(node: unknown): string | null {
  if (!isRecord(node) || node.type !== "expr_list" || !Array.isArray(node.value)) return null;
  const values = node.value.map(literalToText);
  if (values.some((value) => value === null)) return null;
  return values.sort().join(",");
}

function extractOneStatement(statement: AstNode): SqlStructure {
  const fromEntries = collectFromEntries(statement);
  const aliasMap = buildAliasMap(fromEntries);
  const singleTable = fromEntries.length === 1 ? fromEntries[0].table.toLowerCase() : null;

  const tables = new Set(fromEntries.map((entry) => entry.table.toLowerCase()));

  const columns = new Set<string>();
  const columnRefTargets: unknown[] = [
    statement.columns,
    statement.where,
    statement.groupby,
    statement.having,
    statement.orderby,
    ...fromEntries.map((entry) => entry.on),
  ];
  for (const target of columnRefTargets) {
    const refs: AstNode[] = [];
    collectColumnRefs(target, refs);
    for (const ref of refs) {
      const resolved = resolveColumnRef(ref, aliasMap, singleTable);
      if (resolved) columns.add(resolved);
    }
  }

  const joinKeys = new Set<string>();
  const predicates = new Set<string>();

  const joinComparisons: AstNode[] = [];
  for (const entry of fromEntries) collectComparisons(entry.on, joinComparisons);
  const whereComparisons: AstNode[] = [];
  collectComparisons(statement.where, whereComparisons);

  const classifyJoin = (comparison: AstNode) => {
    const operator = typeof comparison.operator === "string" ? comparison.operator : "";
    if (operator !== "=") return false;
    if (typeOf(comparison.left) !== "column_ref" || typeOf(comparison.right) !== "column_ref") {
      return false;
    }
    const left = resolveColumnRef(comparison.left as AstNode, aliasMap, singleTable);
    const right = resolveColumnRef(comparison.right as AstNode, aliasMap, singleTable);
    if (!left || !right) return false;
    const [leftTable] = left.split(".");
    const [rightTable] = right.split(".");
    if (leftTable === rightTable) return false;
    joinKeys.add([left, right].sort().join("="));
    return true;
  };

  for (const comparison of joinComparisons) classifyJoin(comparison);

  for (const comparison of whereComparisons) {
    if (classifyJoin(comparison)) continue;

    const operator = typeof comparison.operator === "string" ? comparison.operator : "";
    const leftIsColumn = typeOf(comparison.left) === "column_ref";
    const rightIsColumn = typeOf(comparison.right) === "column_ref";

    let columnRef: AstNode | null = null;
    let valueText: string | null = null;
    let effectiveOperator = operator;

    if (leftIsColumn && !rightIsColumn) {
      columnRef = comparison.left as AstNode;
      valueText = literalToText(comparison.right) ?? exprListToText(comparison.right);
    } else if (rightIsColumn && !leftIsColumn) {
      columnRef = comparison.right as AstNode;
      valueText = literalToText(comparison.left) ?? exprListToText(comparison.left);
      effectiveOperator = FLIPPED_OPERATOR[operator] ?? operator;
    }

    if (!columnRef || valueText === null) continue;
    const resolved = resolveColumnRef(columnRef, aliasMap, singleTable);
    if (!resolved) continue;
    predicates.add(`${resolved}${effectiveOperator}${valueText}`);
  }

  return { tables, columns, joinKeys, predicates };
}

function unionInto(target: SqlStructure, source: SqlStructure): void {
  for (const table of source.tables) target.tables.add(table);
  for (const column of source.columns) target.columns.add(column);
  for (const joinKey of source.joinKeys) target.joinKeys.add(joinKey);
  for (const predicate of source.predicates) target.predicates.add(predicate);
}

/**
 * Extracts the table set, fully-qualified column set, join-key set, and domain-predicate set
 * from a SQL statement, resolving aliases to base table names. Statements combined with
 * UNION/UNION ALL are merged into one structure. Subqueries in FROM and non-equality/
 * cross-clause joins are not resolved (Phase 0 scope) — see sql-structure.test.ts for coverage.
 */
export function extractSqlStructure(sql: string, dialect: SqlDialect = "sqlite"): SqlStructure {
  const statements = parseStatements(sql, dialect);
  const combined: SqlStructure = {
    tables: new Set(),
    columns: new Set(),
    joinKeys: new Set(),
    predicates: new Set(),
  };
  for (const statement of statements) {
    unionInto(combined, extractOneStatement(statement));
  }
  return combined;
}

const FALLBACK_DIALECTS: SqlDialect[] = ["sqlite", "postgresql", "mysql"];

export type SqlSyntaxValidation =
  | { valid: true; dialect: SqlDialect }
  | { valid: false; error: string };

export function validateSqlSyntax(sql: string): SqlSyntaxValidation {
  if (!sql.trim()) {
    return { valid: false, error: "SQL is empty" };
  }

  let firstError: unknown = null;
  for (const dialect of FALLBACK_DIALECTS) {
    try {
      const statements = parseStatements(sql, dialect);
      if (statements.length > 0) {
        return { valid: true, dialect };
      }
    } catch (error) {
      firstError = firstError ?? error;
    }
  }

  return {
    valid: false,
    error:
      firstError instanceof Error
        ? firstError.message
        : "SQL parser produced no statements",
  };
}

export function isReadOnlySqlSyntax(sql: string): boolean {
  if (!sql.trim()) return false;

  for (const dialect of FALLBACK_DIALECTS) {
    try {
      const statements = parseStatements(sql, dialect);
      return (
        statements.length > 0 &&
        statements.every((statement) => statement.type === "select")
      );
    } catch {
      continue;
    }
  }

  return false;
}

/**
 * Like extractSqlStructure, but tries each dialect in FALLBACK_DIALECTS in turn
 * and returns the first successful parse. Benchmark SQL is nominally SQLite, but
 * a meaningful slice of predicted queries use non-SQLite constructs the parser's
 * "sqlite" grammar rejects outright — e.g. window functions (`OVER (...)`) parse
 * fine under "postgresql", and vice versa for dialect-specific operators. Throws
 * only if every dialect fails, carrying the first (sqlite) attempt's error.
 */
export function extractSqlStructureAuto(sql: string): SqlStructure {
  let firstError: unknown = null;
  for (const dialect of FALLBACK_DIALECTS) {
    try {
      return extractSqlStructure(sql, dialect);
    } catch (error) {
      firstError = firstError ?? error;
    }
  }
  throw firstError instanceof Error ? firstError : new Error(String(firstError));
}
