import { describe, expect, it } from "vitest";
import { computeSetF1 } from "../set-f1";

describe("computeSetF1", () => {
  it("scores a perfect match as 1/1/1", () => {
    const result = computeSetF1(new Set(["a", "b"]), new Set(["b", "a"]));
    expect(result).toMatchObject({ precision: 1, recall: 1, f1: 1 });
  });

  it("scores two empty sets as a trivial full match", () => {
    const result = computeSetF1(new Set(), new Set());
    expect(result).toMatchObject({ precision: 1, recall: 1, f1: 1 });
  });

  it("scores an empty prediction against a non-empty gold as a total miss", () => {
    const result = computeSetF1(new Set(), new Set(["a", "b"]));
    expect(result).toMatchObject({ precision: 0, recall: 0, f1: 0 });
    expect(result.goldOnly).toEqual(["a", "b"]);
  });

  it("computes the financial__89 table-retrieval numbers exactly (P=1/8, R=1/2, F1=0.2)", () => {
    const predicted = new Set(["account", "card", "client", "di", "disp", "loan", "order", "trans"]);
    const gold = new Set(["district", "account"]);
    const result = computeSetF1(predicted, gold);
    expect(result.precision).toBeCloseTo(0.125, 10);
    expect(result.recall).toBeCloseTo(0.5, 10);
    expect(result.f1).toBeCloseTo(0.2, 10);
    expect(result.truePositives).toEqual(["account"]);
    expect(result.goldOnly).toEqual(["district"]);
  });

  it("reports precision/recall separately for a partial overlap", () => {
    const result = computeSetF1(new Set(["a", "b", "c"]), new Set(["b", "c", "d"]));
    expect(result.precision).toBeCloseTo(2 / 3, 10);
    expect(result.recall).toBeCloseTo(2 / 3, 10);
    expect(result.f1).toBeCloseTo(2 / 3, 10);
    expect(result.predictedOnly).toEqual(["a"]);
    expect(result.goldOnly).toEqual(["d"]);
  });
});
