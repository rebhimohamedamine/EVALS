# Eval file pattern

Files end in `.eval.ts` or `.eval.mts`, import from `evals-cli`, and register cases at import time.

```ts
import { describe, expect, it, runEval } from "evals-cli";

describe("agent behavior", () => {
  it("answers a simple question", async () => {
    const result = await runEval({
      model: "gpt-4o",                               // optional, enables cost lookup
      eval: { prompt: "What is 2 + 2?", response: "4" },  // optional: prompt + EXPECTED response shown in the report
      agent: async () => ({                          // function or promise; return the value or { result, usage }
        result: "4",
        usage: { inputTokens: 12, outputTokens: 2, totalTokens: 14 },
      }),
    });

    expect(result).toContain("4");                   // toContain is for strings only
  });

  it.skipIf(!process.env.OPENAI_API_KEY)("calls the real model", async () => {
    // skipped (counted as passed+skipped) when the condition is true
  });
});
```

## API (complete)

- `describe(name, fn)`: groups tests; can be nested (names join as `root > outer > inner`). Runs `fn` immediately to register tests.
- `it(name, async fn)` and `it.skipIf(condition)(name, fn)`: `condition` **true** means skip. No `it.skip`, `it.only`, `beforeEach`, `afterEach` or timeouts.
- `expect(actual)`: `toBe(expected)` (`Object.is`), `toEqual(expected)` (deep, key-order independent), `toBeGreaterThan(n)`, `toBeGreaterThanOrEqual(n)`, `toContain(substring)` (fails if `actual` is not a string). A failed assertion throws `AssertionError` carrying `expected` and `received`, which the report shows. Any other thrown error also fails the case (message only).
- `runEval({ agent, model?, eval? })` returns the agent's result:
  - `agent`: a function returning a value/promise, or a promise.
  - Output unwrapping: if the agent returns an object with a `result` key **and** either a `usage` key or no other keys, it is unwrapped into `result` + `usage`. Otherwise the whole value is the result. Pitfall: an agent that legitimately returns `{ result: ... }` alone gets unwrapped.
  - `usage`: `{ inputTokens, outputTokens, totalTokens }`.
  - `eval: { prompt, response }` is recorded as descriptive metadata (`response` = the expected value); the agent's actual output is stored next to it as `actual`. It is **not** compared automatically; add an `expect`.
  - `model` is stored on the case and used for cost lookup.
  - Only the most recent `runEval` call in a case is recorded.
- Also exported: `AssertionError`, `getRegistry`, `resetRegistry`, `runRegistry` (used by the runner), and the types `ObjectEval`, `TokenUsage`, `EvalResult`, `RunResult`.

## Guidelines

- Keep cases behavior-focused and small: one behavior per `it`, named for the behavior.
- Assert on properties that must hold (contains a fact, valid JSON, a number in range), not exact prose, unless exact output is required.
- Use `it.skipIf(...)` for optional external dependencies (API keys, running services) so the run stays green without them.
- Capture `model` and `usage` whenever the agent exposes them; that is what feeds the report's cost and token views.
- Put secrets in `.env.evals` / `.env.test`, never in the file.
- Cases run sequentially; a slow LLM call blocks the next. Keep the set small or split across files/folders.
- For LLM-judged or dataset-scale scoring, dashboards and run comparison, use `evalSuite` from `evals-evaluator` instead.
