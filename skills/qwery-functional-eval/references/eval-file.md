# Eval File Pattern

```ts
import { describe, expect, it, runEval } from "evals-cli";

describe("agent behavior", () => {
  it("answers a simple question", async () => {
    const result = await runEval({
      model: "gpt-4o",
      eval: {
        prompt: "What is 2 + 2?",
        response: "4",
      },
      agent: async () => {
        return "4";
      },
    });

    expect(result).toContain("4");
  });
});
```

Guidelines:

- Keep cases behavior-focused.
- Use `it.skipIf(condition)` for optional external dependencies.
- Include model and usage metadata when the agent exposes them.
- Avoid brittle assertions over exact prose unless exact output is required.

