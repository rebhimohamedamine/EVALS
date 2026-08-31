import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listBirdSqlitePaths } from "../bird-duckdb";

describe("listBirdSqlitePaths", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      try {
      rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore cleanup failures in tests
      }
    }
  });

  it("lists sqlite files for requested database ids", () => {
    const root = mkdtempSync(join(tmpdir(), "bird-duckdb-"));
    tempDirs.push(root);
    const databaseDir = resolve(root, "database", "financial");
    mkdirSync(databaseDir, { recursive: true });
    const sqlitePath = join(databaseDir, "financial.sqlite");
    writeFileSync(sqlitePath, "");

    const paths = listBirdSqlitePaths(root, ["financial"]);

    expect(paths).toEqual([sqlitePath]);
  });
});
