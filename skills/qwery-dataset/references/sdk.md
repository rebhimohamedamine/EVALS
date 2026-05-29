# Dataset SDK

Use `EvalClient` from `@qwery/tracing-sdk` for TypeScript/Node workflows.

```ts
import { EvalClient } from "@qwery/tracing-sdk";

const client = new EvalClient(process.env.EVAL_BASE_URL ?? "http://localhost:4097");

const dataset = await client.createDataset({
  projectId: "my-project",
  name: "my-dataset",
  description: "Created for regression evals",
  sourceType: "manual",
  rows: [
    {
      id: "case-1",
      datasetId: "",
      versionId: "",
      input: "What is 2 + 2?",
      groundTruth: "4",
      metadata: { caseId: "case-1" },
      createdAt: new Date().toISOString(),
    },
  ],
  versionLabel: "baseline",
});
```

Prefer `findOrCreateDataset`, `uploadExamples`, `getDataset`, `getDatasetContent`, and `listDatasetVersions` when working at a lower level.

