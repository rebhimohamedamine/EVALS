import { afterEach, describe, expect, it } from "vitest";
import {
  expandProjectIdsForQuery,
  resetProjectIdAliasesForTests,
  resolveCanonicalProjectId,
} from "../project-id-aliases";

describe("project id aliases", () => {
  const originalEnv = process.env["PROJECT_ID_ALIASES"];

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env["PROJECT_ID_ALIASES"];
    } else {
      process.env["PROJECT_ID_ALIASES"] = originalEnv;
    }
    resetProjectIdAliasesForTests();
  });

  it("expands legacy UUID ids when querying a canonical slug", () => {
    process.env["PROJECT_ID_ALIASES"] = JSON.stringify({
      "2c6ac70c-2118-4271-8f83-f9313620d5b1": "qwery-core",
    });

    expect(resolveCanonicalProjectId("2c6ac70c-2118-4271-8f83-f9313620d5b1")).toBe(
      "qwery-core",
    );
    expect(expandProjectIdsForQuery("qwery-core")).toEqual([
      "qwery-core",
      "2c6ac70c-2118-4271-8f83-f9313620d5b1",
    ]);
  });
});
