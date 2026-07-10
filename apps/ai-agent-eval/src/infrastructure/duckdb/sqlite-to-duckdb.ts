import { existsSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

type DuckDbQueryResult = {
  getRowObjectsJS: () => Promise<Array<Record<string, unknown>>>;
};

type DuckDbConnection = {
  run: (sql: string) => Promise<DuckDbQueryResult>;
  closeSync: () => void;
};

type DuckDbInstance = {
  connect: () => Promise<DuckDbConnection>;
  closeSync: () => void;
};

type DuckDbModule = {
  DuckDBInstance: {
    create: (path?: string) => Promise<DuckDbInstance>;
  };
};

export type DuckDbConversionSummary = {
  duckdbPath: string;
  tableCount: number;
  rowCount: number;
  relationshipCount: number;
  tables: Array<{ name: string; rows: number }>;
};

export type BuildDuckDbFromSQLiteParams = {
  sqlitePath: string;
  duckdbPath: string;
  databaseId?: string;
  allVarchar?: boolean;
  allowEmpty?: boolean;
};

const duckDbConversionCache = new Map<
  string,
  Promise<DuckDbConversionSummary>
>();

function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export async function importDuckDb(): Promise<DuckDbModule> {
  const dynamicImport = new Function(
    "modulePath",
    "return import(modulePath);",
  ) as (modulePath: string) => Promise<unknown>;

  try {
    return (await dynamicImport("@duckdb/node-api")) as DuckDbModule;
  } catch {
    const require = createRequire(import.meta.url);
    const moduleDir = dirname(fileURLToPath(import.meta.url));
    const baseRoots = new Set<string>([
      process.cwd(),
      resolve(process.cwd(), ".."),
      resolve(process.cwd(), "..", ".."),
      resolve(process.cwd(), "..", "..", ".."),
      moduleDir,
      resolve(moduleDir, ".."),
      resolve(moduleDir, "..", ".."),
      resolve(moduleDir, "..", "..", ".."),
      resolve(moduleDir, "..", "..", "..", ".."),
      resolve(moduleDir, "..", "..", "..", "..", ".."),
    ]);
    const searchPaths = new Set<string>();
    for (const root of baseRoots) {
      searchPaths.add(root);
      searchPaths.add(resolve(root, "packages", "agent-factory-sdk"));
      searchPaths.add(resolve(root, "apps", "ai-agent-eval"));
      searchPaths.add(resolve(root, "another-qwery", "qwery-core"));
      searchPaths.add(
        resolve(root, "another-qwery", "qwery-core", "packages", "agent-factory-sdk"),
      );
      searchPaths.add(resolve(root, "qwery-core"));
      searchPaths.add(resolve(root, "qwery-core", "packages", "agent-factory-sdk"));
    }

    let lastError: unknown = null;
    for (const searchPath of searchPaths) {
      try {
        const resolvedPath = require.resolve("@duckdb/node-api", {
          paths: [searchPath],
        });
        return (await dynamicImport(
          pathToFileURL(resolvedPath).href,
        )) as DuckDbModule;
      } catch (error) {
        lastError = error;
      }
    }

    throw new Error(
      `Unable to load @duckdb/node-api for SQLite to DuckDB conversion. Install it in qwery-eval or keep a neighboring qwery-core workspace with dependencies installed. Last error: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
    );
  }
}

async function resolveSqliteMasterRef(
  connection: DuckDbConnection,
  sqliteCatalog: string,
): Promise<string> {
  const quotedCatalog = quoteIdentifier(sqliteCatalog);
  const candidates = [
    `${quotedCatalog}.main.sqlite_master`,
    `${quotedCatalog}.sqlite_master`,
    "main.sqlite_master",
    "sqlite_master",
  ];

  for (const candidate of candidates) {
    try {
      const probe = await connection.run(
        `SELECT 1 FROM ${candidate} WHERE type = 'table' LIMIT 1;`,
      );
      await probe.getRowObjectsJS();
      return candidate;
    } catch {
      // Try the next catalog shape.
    }
  }

  throw new Error(
    `Could not resolve sqlite_master for attached SQLite catalog ${sqliteCatalog}.`,
  );
}

export function duckdbSiblingPathFromSqlite(sqlitePath: string): string {
  return resolve(dirname(sqlitePath), `${baseNameWithoutExt(sqlitePath)}.duckdb`);
}

function baseNameWithoutExt(path: string): string {
  const fileName = path.split(/[/\\]/).pop() ?? path;
  return fileName.replace(/\.(sqlite|db)$/i, "");
}

export async function buildDuckDbFromSQLite({
  sqlitePath,
  duckdbPath,
  allVarchar = false,
  allowEmpty = false,
}: BuildDuckDbFromSQLiteParams): Promise<DuckDbConversionSummary> {
  if (!sqlitePath || !existsSync(sqlitePath)) {
    throw new Error(`SQLite database does not exist: ${sqlitePath}`);
  }

  const resolvedDuckDbPath = resolve(duckdbPath);
  const cacheKey = `${sqlitePath}\0${resolvedDuckDbPath}\0${allVarchar}\0${allowEmpty}`;
  const cached = duckDbConversionCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const conversion = buildDuckDbFromSQLiteUncached(
    resolve(sqlitePath),
    resolvedDuckDbPath,
    allVarchar,
    allowEmpty,
  );
  duckDbConversionCache.set(cacheKey, conversion);
  try {
    return await conversion;
  } catch (error) {
    duckDbConversionCache.delete(cacheKey);
    throw error;
  }
}

async function buildDuckDbFromSQLiteUncached(
  sqlitePath: string,
  duckdbPath: string,
  allVarchar: boolean,
  allowEmpty: boolean,
): Promise<DuckDbConversionSummary> {
  await mkdir(dirname(duckdbPath), { recursive: true });
  await rm(duckdbPath, { force: true });
  await rm(`${duckdbPath}.wal`, { force: true });

  const duckdb = await importDuckDb();
  const instance = await duckdb.DuckDBInstance.create(duckdbPath);
  const connection = await instance.connect();
  const sqliteCatalog = "bird_sqlite";
  const quotedCatalog = quoteIdentifier(sqliteCatalog);

  try {
    try {
      await connection.run("INSTALL sqlite;");
    } catch {
      // The extension may already be installed or bundled.
    }
    await connection.run("LOAD sqlite;");
    if (allVarchar) {
      await connection.run("SET sqlite_all_varchar = true;");
    }
    await connection.run(
      `ATTACH ${sqlLiteral(sqlitePath)} AS ${quotedCatalog} (TYPE SQLITE);`,
    );

    const sqliteMasterRef = await resolveSqliteMasterRef(
      connection,
      sqliteCatalog,
    );
    const schemaResult = await connection.run(`
      SELECT name, sql
      FROM ${sqliteMasterRef}
      WHERE type = 'table'
        AND name NOT LIKE 'sqlite_%'
        AND sql IS NOT NULL
      ORDER BY name;
    `);
    const schemaRows = (await schemaResult.getRowObjectsJS()).flatMap((row) =>
      typeof row["name"] === "string" && typeof row["sql"] === "string"
        ? [{ name: row["name"], sql: row["sql"] }]
        : [],
    );

    if (schemaRows.length === 0) {
      throw new Error(`SQLite database has no user tables: ${sqlitePath}`);
    }

    let relationshipCount = 0;
    if (!allVarchar) {
      for (const row of schemaRows) {
        relationshipCount += (row.sql.match(/FOREIGN\s+KEY/gi) ?? []).length;
        const createSql = row.sql
          .replace(/AUTOINCREMENT/gi, "")
          .replace(/WITHOUT ROWID/gi, "")
          .replace(/STRICT/gi, "");
        await connection.run(createSql);
      }
    } else {
      for (const row of schemaRows) {
        relationshipCount += (row.sql.match(/FOREIGN\s+KEY/gi) ?? []).length;
      }
    }

    const tableSummaries: Array<{ name: string; rows: number }> = [];
    for (const row of schemaRows) {
      const tableName = row.name;
      const sourceTableCandidates = [
        `${quotedCatalog}.main.${quoteIdentifier(tableName)}`,
        `${quotedCatalog}.${quoteIdentifier(tableName)}`,
      ];

      let inserted = false;
      let lastInsertError: unknown = null;
      for (const sourceTableRef of sourceTableCandidates) {
        try {
          if (allVarchar) {
            await connection.run(`
              CREATE TABLE ${quoteIdentifier(tableName)} AS
              SELECT *
              FROM ${sourceTableRef};
            `);
          } else {
            await connection.run(`
              INSERT INTO ${quoteIdentifier(tableName)}
              SELECT *
              FROM ${sourceTableRef};
            `);
          }
          inserted = true;
          break;
        } catch (error) {
          lastInsertError = error;
          // Try the next source namespace.
        }
      }

      if (!inserted) {
        throw new Error(
          `Could not copy rows for SQLite table ${tableName}: ${
            lastInsertError instanceof Error
              ? lastInsertError.message
              : String(lastInsertError)
          }`,
        );
      }

      const countResult = await connection.run(
        `SELECT COUNT(*) AS rows FROM ${quoteIdentifier(tableName)};`,
      );
      const countRows = await countResult.getRowObjectsJS();
      const countValue = countRows[0]?.["rows"];
      tableSummaries.push({
        name: tableName,
        rows:
          typeof countValue === "number"
            ? countValue
            : Number.parseInt(String(countValue ?? "0"), 10),
      });
    }

    if (!allVarchar) {
      const indexResult = await connection.run(`
        SELECT name, sql
        FROM ${sqliteMasterRef}
        WHERE type = 'index'
          AND sql IS NOT NULL
        ORDER BY name;
      `);
      const indexRows = await indexResult.getRowObjectsJS();
      for (const row of indexRows) {
        if (typeof row["sql"] !== "string") continue;
        try {
          await connection.run(row["sql"]);
        } catch {
          // Index syntax differs across engines; data and relationships are the priority.
        }
      }
    }

    const rowCount = tableSummaries.reduce((sum, table) => sum + table.rows, 0);
    if (tableSummaries.length === 0 || (!allowEmpty && rowCount === 0)) {
      throw new Error(
        `DuckDB conversion produced no rows for ${sqlitePath}. Refusing to use empty database.`,
      );
    }

    return {
      duckdbPath,
      tableCount: tableSummaries.length,
      rowCount,
      relationshipCount,
      tables: tableSummaries,
    };
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
}

export type BuildDuckDbFromCsvParams = {
  csvDir: string;
  duckdbPath: string;
  databaseId?: string;
  allVarchar?: boolean;
  allowEmpty?: boolean;
};

export async function buildDuckDbFromCsv(
  params: BuildDuckDbFromCsvParams,
): Promise<DuckDbConversionSummary> {
  const { csvDir, duckdbPath, databaseId, allVarchar, allowEmpty } = params;
  const cached = duckDbConversionCache.get(duckdbPath);
  if (cached) return cached;

  if (!existsSync(csvDir)) {
    throw new Error(`CSV directory not found: ${csvDir}`);
  }

  const csvFiles = (await readdir(csvDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.csv$/i.test(entry.name))
    .map((entry) => ({ name: entry.name.replace(/\.csv$/i, ""), path: resolve(csvDir, entry.name) }));

  if (csvFiles.length === 0) {
    throw new Error(`No CSV files found in ${csvDir}.`);
  }

  const promise = (async () => {
    const module = await importDuckDb();
    const instance = await module.DuckDBInstance.create(duckdbPath);
    const connection = await instance.connect();

    try {
      const tableSummaries: Array<{ name: string; rows: number }> = [];

      for (const csv of csvFiles) {
        const tableName = csv.name;
        const quotedTable = quoteIdentifier(tableName);
        const quotedPath = sqlLiteral(csv.path.replace(/\\/g, "/"));
        const header = "HEADER";
        const columnsSpec = allVarchar
          ? "AUTO_DETECT=true all_varchar=true"
          : "AUTO_DETECT=true";
        try {
          await connection.run(
            `CREATE TABLE ${quotedTable} AS SELECT * FROM read_csv(${quotedPath}, ${header}=true, ${columnsSpec});`,
          );
          const countResult = await connection.run(
            `SELECT COUNT(*)::INTEGER AS count FROM ${quotedTable};`,
          );
          const countRows = await countResult.getRowObjectsJS();
          const rows = typeof countRows[0]?.["count"] === "number"
            ? countRows[0]["count"]
            : Number(countRows[0]?.["count"] ?? 0);
          tableSummaries.push({ name: tableName, rows });
        } catch (error) {
          if (!allowEmpty) throw error;
          console.warn(
            `[duckdb-csv] skipped table ${tableName}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }

      const rowCount = tableSummaries.reduce((sum, table) => sum + table.rows, 0);
      if (tableSummaries.length === 0 || (!allowEmpty && rowCount === 0)) {
        throw new Error(
          `DuckDB CSV conversion produced no rows for ${csvDir}. Refusing to use empty database.`,
        );
      }

      return {
        duckdbPath,
        tableCount: tableSummaries.length,
        rowCount,
        relationshipCount: 0,
        tables: tableSummaries,
      };
    } finally {
      connection.closeSync();
      instance.closeSync();
    }
  })();

  duckDbConversionCache.set(duckdbPath, promise);
  try {
    return await promise;
  } catch (error) {
    duckDbConversionCache.delete(duckdbPath);
    throw error;
  }
}
