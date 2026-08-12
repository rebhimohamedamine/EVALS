import { describe, expect, it } from "vitest";
import { extractJsonObjectText } from "../judge-json-completion.adapter";

describe("extractJsonObjectText", () => {
  it("returns plain JSON objects unchanged", () => {
    expect(extractJsonObjectText('{"a":1}')).toBe('{"a":1}');
  });

  it("strips markdown fences", () => {
    expect(extractJsonObjectText('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it("extracts the first object from preamble/trailing text", () => {
    expect(
      extractJsonObjectText('Sure.\n{"criteria_prompt":"x","changelog":"y"}\nDone.'),
    ).toBe('{"criteria_prompt":"x","changelog":"y"}');
  });
});
