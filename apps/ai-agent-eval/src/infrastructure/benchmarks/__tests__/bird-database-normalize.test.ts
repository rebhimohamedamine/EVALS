// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BIRD_ON_DISK_DATABASE_DIR,
  birdSqliteRelativePath,
  normalizeBirdDatabaseLayout,
} from "../bird-database-normalize";

describe("when normalizing BIRD archive layout", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("copies archive databases into database/<db_id>/ like Spider", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "bird-normalize-"));
    tempDirs.push(dataDir);

    const archiveDbDir = resolve(dataDir, "dev_20240627", "dev_databases", "formula_1");
    mkdirSync(archiveDbDir, { recursive: true });
    writeFileSync(join(archiveDbDir, "formula_1.sqlite"), "sqlite");

    const result = await normalizeBirdDatabaseLayout({
      dataDir,
      archiveDatabaseDir: "dev_databases",
    });

    expect(result.normalized).toBe(1);
    expect(result.datasourceRoot).toBe(dataDir);
    expect(
      readFileSync(
        resolve(dataDir, birdSqliteRelativePath("formula_1")),
        "utf8",
      ),
    ).toBe("sqlite");
    expect(
      readFileSync(
        resolve(dataDir, BIRD_ON_DISK_DATABASE_DIR, "formula_1", "formula_1.sqlite"),
        "utf8",
      ),
    ).toBe("sqlite");
  });
});
