export type EvalDataset = {
  id: string;
  projectId: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
};

export type DatasetExample = {
  id: string;
  datasetId: string;
  input: string;
  goldenOutput: string;
  groundTruth?: string;
  context: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type ConversationDataset = {
  id: string;
  projectId: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
};

export type ConversationTurn = {
  userMessage: string;
  goldenResponse: string | null;
};

export type ConversationExample = {
  id: string;
  datasetId: string;
  turns: ConversationTurn[];
  metadata: Record<string, unknown>;
  createdAt: string;
};
