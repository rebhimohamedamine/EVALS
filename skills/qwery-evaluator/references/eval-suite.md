# Eval Suite

Use `evalSuite` from `@qwery/tracing-sdk/eval`.

```ts
import { evalSuite } from "@qwery/tracing-sdk/eval";

await evalSuite("My Agent", {
  baseUrl: process.env.EVAL_BASE_URL ?? "http://localhost:4097",
  projectId: "my-project",
  datasetName: "my-agent-regression",
  agentVersion: process.env.AGENT_VERSION ?? "dev",
  metrics: {
    overall: ["string_similarity"],
    tool: ["tool_called"],
  },
  cases: [
    {
      id: "case-1",
      input: "What is 2 + 2?",
      groundTruth: "4",
      agent: async (input) => runAgent(input),
      customMetrics: [
        {
          name: "mentions_four",
          fn: (output) => /\b4\b|four/i.test(output) ? 1 : 0,
        },
      ],
    },
  ],
});
```

Use trace or session resolvers on cases when evidence is available.

