import type { DatasetId } from "./evaluation";
import type { ConversationDatasetId } from "./conversation-eval";

export type DatasetVersionRecord = {
  readonly id: string;
  readonly datasetId: DatasetId;
  readonly versionNumber: number;
  readonly label: string;
  readonly exampleCount: number;
  readonly createdAt: Date;
};

export type ConversationDatasetVersionRecord = {
  readonly id: string;
  readonly datasetId: ConversationDatasetId;
  readonly versionNumber: number;
  readonly label: string;
  readonly exampleCount: number;
  readonly createdAt: Date;
};

export function parseDatasetVersionNumber(versionId: string): number | null {
  const match = versionId.match(/:v(\d+)$/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function datasetVersionLabel(versionNumber: number) {
  return `v${versionNumber}`;
}
