import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseOtlpBatch } from "../otlp.parser";

const fixtureDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../__fixtures__",
);

describe("OTLP parser", () => {
  it("parses sample OTLP JSON fixture into internal traces", () => {
    const request = JSON.parse(
      readFileSync(join(fixtureDir, "sample-otlp-traces.json"), "utf8"),
    );
    const batch = parseOtlpBatch({ request });

    expect(batch.traces).toHaveLength(1);
    expect(batch.traces[0]?.projectId).toBe("demo");
    expect(batch.traces[0]?.modelName).toBe("gpt-5-mini");
    expect(batch.traces[0]?.origin).toBe("application");
    expect(batch.traces[0]?.spans).toHaveLength(1);
    expect(batch.traces[0]?.spans[0]?.stepType).toBe("llm_call");
    expect(batch.traces[0]?.spans[0]?.tokenUsage?.totalTokens).toBe(150);
  });
});
