import { describe, expect, it } from "vitest";
import { computeRunCompleteness } from "../run-completeness";

describe("computeRunCompleteness", () => {
  it("is complete when every dataset example has a result", () => {
    const result = computeRunCompleteness(["a", "b", "c"], ["c", "a", "b"]);
    expect(result).toEqual({ totalCases: 3, completedCases: 3, isComplete: true });
  });

  it("is incomplete when a run was killed partway through", () => {
    const result = computeRunCompleteness(["a", "b", "c", "d", "e"], ["a", "b"]);
    expect(result).toEqual({ totalCases: 5, completedCases: 2, isComplete: false });
  });

  it("does not count a duplicate result for the same example twice", () => {
    const result = computeRunCompleteness(["a", "b"], ["a", "a", "a"]);
    expect(result).toEqual({ totalCases: 2, completedCases: 1, isComplete: false });
  });

  it("ignores a result for an example not in the dataset (stale rerun of a removed case)", () => {
    const result = computeRunCompleteness(["a", "b"], ["a", "b", "z"]);
    expect(result).toEqual({ totalCases: 2, completedCases: 2, isComplete: true });
  });

  it("is not complete for an empty dataset (nothing to cover is not a finished run)", () => {
    const result = computeRunCompleteness([], []);
    expect(result).toEqual({ totalCases: 0, completedCases: 0, isComplete: false });
  });
});
