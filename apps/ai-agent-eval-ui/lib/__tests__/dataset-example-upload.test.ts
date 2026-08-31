import { afterEach, describe, expect, it, vi } from "vitest";

import { addExamplesToDataset } from "@/lib/api/evaluation";
import {
  DATASET_EXAMPLE_UPLOAD_BATCH_SIZE,
  chunkItems,
  uploadDatasetExamplesInBatches,
} from "../dataset-example-upload";

vi.mock("@/lib/api/evaluation", () => ({
  addExamplesToDataset: vi.fn(),
}));

const addExamplesToDatasetMock = vi.mocked(addExamplesToDataset);

describe("chunkItems", () => {
  it("splits items into fixed-size batches", () => {
    expect(chunkItems([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe("uploadDatasetExamplesInBatches", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("uploads examples in batches and reports progress", async () => {
    addExamplesToDatasetMock.mockImplementation(async (_datasetId, batch) => ({
      count: batch.length,
      examples: [],
    }));

    const rows = Array.from({ length: 1200 }, (_, index) => ({
      input: `q${index}`,
      goldenOutput: `a${index}`,
    }));

    const progress: Array<{ uploaded: number; total: number }> = [];
    const result = await uploadDatasetExamplesInBatches("ds-1", rows, {
      batchSize: 500,
      onProgress: (value) => progress.push(value),
    });

    expect(addExamplesToDatasetMock).toHaveBeenCalledTimes(3);
    expect(addExamplesToDatasetMock.mock.calls[0]?.[1]?.length).toBe(500);
    expect(addExamplesToDatasetMock.mock.calls[1]?.[1]?.length).toBe(500);
    expect(addExamplesToDatasetMock.mock.calls[2]?.[1]?.length).toBe(200);
    expect(result.count).toBe(1200);
    expect(progress).toEqual([
      { uploaded: 500, total: 1200 },
      { uploaded: 1000, total: 1200 },
      { uploaded: 1200, total: 1200 },
    ]);
  });

  it("uses the default batch size constant", async () => {
    addExamplesToDatasetMock.mockResolvedValue({ count: 1, examples: [] });

    const rows = Array.from({ length: DATASET_EXAMPLE_UPLOAD_BATCH_SIZE + 1 }, (_, index) => ({
      input: `q${index}`,
      goldenOutput: `a${index}`,
    }));

    await uploadDatasetExamplesInBatches("ds-2", rows);

    expect(addExamplesToDatasetMock).toHaveBeenCalledTimes(2);
  });
});
