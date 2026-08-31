import { addExamplesToDataset } from "@/lib/api/evaluation";

export const DATASET_EXAMPLE_UPLOAD_BATCH_SIZE = 500;

export type DatasetExampleUploadRow = {
  input: string;
  output?: unknown;
  context?: string;
  goldenOutput: string;
  metadata?: Record<string, unknown>;
  versionId?: string;
};

export type DatasetExampleUploadProgress = {
  uploaded: number;
  total: number;
};

export function chunkItems<T>(items: T[], batchSize: number): T[][] {
  if (batchSize <= 0) {
    throw new Error("batchSize must be greater than zero.");
  }

  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += batchSize) {
    chunks.push(items.slice(start, start + batchSize));
  }
  return chunks;
}

export async function uploadDatasetExamplesInBatches(
  datasetId: string,
  examples: DatasetExampleUploadRow[],
  options?: {
    batchSize?: number;
    onProgress?: (progress: DatasetExampleUploadProgress) => void;
  },
): Promise<{ count: number }> {
  const batchSize = options?.batchSize ?? DATASET_EXAMPLE_UPLOAD_BATCH_SIZE;
  const total = examples.length;

  if (total === 0) {
    return { count: 0 };
  }

  let uploaded = 0;
  const batches = chunkItems(examples, batchSize);

  for (const batch of batches) {
    const result = await addExamplesToDataset(datasetId, batch);
    uploaded += result.count;
    options?.onProgress?.({ uploaded, total });
  }

  return { count: uploaded };
}
