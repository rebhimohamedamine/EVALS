import { describe, expect, it } from "vitest";
import { packExampleMetadata } from "../dataset-example-metadata";

describe("packExampleMetadata", () => {
  it("returns metadata untouched when there is nothing to pack", () => {
    expect(packExampleMetadata({ metadata: { caseId: "c1" } })).toEqual({
      caseId: "c1",
    });
    expect(packExampleMetadata({})).toBeUndefined();
  });

  it("stores helpers and expectedTools as JSON strings the SDKs read back", () => {
    const packed = packExampleMetadata({
      metadata: { caseId: "c1" },
      helpers: { tolerance: 0.1 },
      expectedTools: ["run_sql", { name: "search", required: true }],
    });

    expect(packed).toEqual({
      caseId: "c1",
      __v2_helpers: '{"tolerance":0.1}',
      __v2_expectedTools: '["run_sql",{"name":"search","required":true}]',
    });
  });
});
