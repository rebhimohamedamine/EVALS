import { describe, expect, it } from "vitest";

import {
  filterConversationExamplesToCurrentVersion,
  filterToCurrentVersion,
} from "../../domain/dataset-version";
import {
  createConversationDataset,
  createConversationExample,
} from "../../domain/conversation-eval";
import {
  createDataset,
  createDatasetExample,
} from "../../domain/evaluation";

describe("filterToCurrentVersion", () => {
  it("filters examples to the dataset currentVersionId when set", () => {
    const dataset = createDataset({
      name: "ds",
      currentVersionId: "ds-1:v2",
    });
    const v1 = createDatasetExample({
      datasetId: dataset.id,
      versionId: "ds-1:v1",
      input: "q1",
      goldenOutput: "a1",
    });
    const v2 = createDatasetExample({
      datasetId: dataset.id,
      versionId: "ds-1:v2",
      input: "q2",
      goldenOutput: "a2",
    });

    const filtered = filterToCurrentVersion(dataset, [v1, v2]);
    expect(filtered).toEqual([v2]);
  });

  it("falls back to the highest embedded version when currentVersionId is null", () => {
    const dataset = createDataset({ name: "ds", currentVersionId: null });
    const v1 = createDatasetExample({
      datasetId: dataset.id,
      versionId: "ds-1:v1",
      input: "q1",
      goldenOutput: "a1",
      metadata: { __datasetVersion: 1 },
    });
    const v2 = createDatasetExample({
      datasetId: dataset.id,
      versionId: "ds-1:v2",
      input: "q2",
      goldenOutput: "a2",
      metadata: { __datasetVersion: 2 },
    });

    const filtered = filterToCurrentVersion(dataset, [v1, v2]);
    expect(filtered).toEqual([v2]);
  });
});

describe("filterConversationExamplesToCurrentVersion", () => {
  it("filters conversation examples to currentVersionId", () => {
    const base = createConversationDataset({ name: "conv" });
    const dataset = { ...base, currentVersionId: `${base.id}:v2` };
    const v1 = createConversationExample({
      datasetId: dataset.id,
      versionId: `${dataset.id}:v1`,
      turns: [{ input: "hi", groundTruth: "hello" }],
    });
    const v2 = createConversationExample({
      datasetId: dataset.id,
      versionId: `${dataset.id}:v2`,
      turns: [{ input: "bye", groundTruth: "goodbye" }],
    });

    const filtered = filterConversationExamplesToCurrentVersion(dataset, [v1, v2]);
    expect(filtered).toEqual([v2]);
  });
});
