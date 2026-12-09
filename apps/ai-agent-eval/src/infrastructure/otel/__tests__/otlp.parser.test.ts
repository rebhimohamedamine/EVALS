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

  describe("span errors", () => {
    type FixtureSpan = Record<string, unknown>;

    function parseWithFailedChild(overrides: FixtureSpan) {
      const request = JSON.parse(
        readFileSync(join(fixtureDir, "sample-otlp-traces.json"), "utf8"),
      );
      const spans: FixtureSpan[] = request.resourceSpans[0].scopeSpans[0].spans;
      spans[1] = { ...spans[1], ...overrides };
      const batch = parseOtlpBatch({ request });
      return batch.traces[0]?.spans.find((span) => span.error !== null);
    }

    const exceptionEvent = (attributes: Record<string, string>) => ({
      name: "exception",
      timeUnixNano: "1000000000300000000",
      attributes: Object.entries(attributes).map(([key, stringValue]) => ({
        key,
        value: { stringValue },
      })),
    });

    it("uses the status message when present", () => {
      const span = parseWithFailedChild({
        status: { code: 2, message: "relation \"users\" does not exist" },
      });

      expect(span?.error).toBe("relation \"users\" does not exist");
    });

    it("falls back to the exception event message when status has none", () => {
      const span = parseWithFailedChild({
        status: { code: 2 },
        events: [
          exceptionEvent({
            "exception.type": "SqlError",
            "exception.message": "syntax error at or near SELEC",
            "exception.stacktrace": "SqlError: syntax error\n    at run (db.ts:1)",
          }),
        ],
      });

      expect(span?.error).toBe("SqlError: syntax error at or near SELEC");
      expect(span?.metadata["exception.stacktrace"]).toContain("at run (db.ts:1)");
    });

    it("keeps the generic text only when nothing describes the failure", () => {
      const span = parseWithFailedChild({ status: { code: 2 } });

      expect(span?.error).toBe("span error");
    });

    it("does not mark a span as failed from an exception event alone", () => {
      const span = parseWithFailedChild({
        status: { code: 1 },
        events: [exceptionEvent({ "exception.message": "handled" })],
      });

      expect(span).toBeUndefined();
    });
  });
});
