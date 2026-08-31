import { addConversationExamplesToDataset } from "@/lib/api/evaluation";

export const CONVERSATION_EXAMPLE_UPLOAD_BATCH_SIZE = 200;

export type ConversationExampleUploadRow = {
  versionId?: string;
  turns: Array<{
    input: string;
    groundTruth: string;
    output?: unknown;
    metadata?: Record<string, unknown>;
  }>;
  metadata?: Record<string, unknown>;
};

export type ConversationExampleUploadProgress = {
  uploaded: number;
  total: number;
};

function chunkItems<T>(items: T[], batchSize: number): T[][] {
  if (batchSize <= 0) {
    throw new Error("batchSize must be greater than zero.");
  }

  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += batchSize) {
    chunks.push(items.slice(start, start + batchSize));
  }
  return chunks;
}

export async function uploadConversationExamplesInBatches(
  datasetId: string,
  examples: ConversationExampleUploadRow[],
  options?: {
    batchSize?: number;
    onProgress?: (progress: ConversationExampleUploadProgress) => void;
  },
): Promise<{ count: number }> {
  const batchSize = options?.batchSize ?? CONVERSATION_EXAMPLE_UPLOAD_BATCH_SIZE;
  const total = examples.length;

  if (total === 0) {
    return { count: 0 };
  }

  let uploaded = 0;
  const batches = chunkItems(examples, batchSize);

  for (const batch of batches) {
    const result = await addConversationExamplesToDataset(datasetId, batch);
    uploaded += result.count;
    options?.onProgress?.({ uploaded, total });
  }

  return { count: uploaded };
}
