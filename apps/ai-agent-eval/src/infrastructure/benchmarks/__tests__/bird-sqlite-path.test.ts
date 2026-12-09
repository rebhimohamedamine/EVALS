import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveBirdSqliteDatabasePath } from "../bird-sqlite-path";
import { getBenchmarkDataDir } from "../../persistence/benchmark-data-dir";

// Needs the real, downloaded BIRD benchmark corpus on disk (gitignored,
// fetched on demand — see benchmark-data-dir.ts); skip rather than fail when
// it hasn't been downloaded (e.g. plain CI).
describe.skipIf(!existsSync(join(getBenchmarkDataDir(), "bird-dev")))("resolveBirdSqliteDatabasePath", () => {
  it("resolves normalized bird-dev sqlite when stored metadata path is stale", () => {
    const path = resolveBirdSqliteDatabasePath({
      databaseId: "california_schools",
      rawPath:
        "C:\\legacy\\bird\\datasources\\bird-dev\\dev_20240627\\dev_databases\\california_schools\\california_schools.sqlite",
      variantId: "bird-dev",
    });

    expect(path).toContain("california_schools.sqlite");
    expect(path).not.toContain(".duckdb");
    expect(path).toContain("bird-dev");
  });
});
