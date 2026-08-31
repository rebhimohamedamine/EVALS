import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

export type DuckDbConnection = {
  run: (sql: string) => Promise<{
    getRowObjectsJS: () => Promise<Array<Record<string, unknown>>>;
  }>;
  closeSync: () => void;
};

export type DuckDbInstance = {
  connect: () => Promise<DuckDbConnection>;
  closeSync: () => void;
};

export type DuckDbModule = {
  DuckDBInstance: {
    create: (path?: string) => Promise<DuckDbInstance>;
  };
};

export async function importDuckDb(): Promise<DuckDbModule> {
  const dynamicImport = new Function(
    "modulePath",
    "return import(modulePath);",
  ) as (modulePath: string) => Promise<unknown>;

  try {
    return (await dynamicImport("@duckdb/node-api")) as DuckDbModule;
  } catch (directError) {
    try {
      const require = createRequire(import.meta.url);
      const resolvedPath = require.resolve("@duckdb/node-api", {
        paths: [process.cwd()],
      });
      return (await dynamicImport(
        pathToFileURL(resolvedPath).href,
      )) as DuckDbModule;
    } catch (fallbackError) {
      const directMessage =
        directError instanceof Error
          ? directError.message
          : String(directError);
      const fallbackMessage =
        fallbackError instanceof Error
          ? fallbackError.message
          : String(fallbackError);
      throw new Error(
        `Unable to load @duckdb/node-api. direct=${directMessage}; fallback=${fallbackMessage}`,
      );
    }
  }
}
