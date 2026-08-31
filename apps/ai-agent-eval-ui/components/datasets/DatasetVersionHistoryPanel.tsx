"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { DatasetVersionHistory } from "@/components/datasets/DatasetVersionHistory";
import type { DatasetVersionRecord } from "@/lib/api/dataset-versions";
import {
  setConversationDatasetCurrentVersion,
  setEvalDatasetCurrentVersion,
} from "@/lib/api/dataset-versions";
import type { ConversationExample, DatasetExample } from "@/types/evaluation";

type VersionedExample = DatasetExample | ConversationExample;

export function DatasetVersionHistoryPanel({
  datasetId,
  datasetKind,
  versions,
  currentVersionId,
  examples,
}: {
  datasetId: string;
  datasetKind: "single-turn" | "multi-turn";
  versions: DatasetVersionRecord[];
  currentVersionId: string | null;
  examples: VersionedExample[];
}) {
  const router = useRouter();
  const [pendingVersionId, setPendingVersionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSetLatest(versionId: string) {
    setPendingVersionId(versionId);
    setError(null);
    try {
      if (datasetKind === "single-turn") {
        await setEvalDatasetCurrentVersion(datasetId, versionId);
      } else {
        await setConversationDatasetCurrentVersion(datasetId, versionId);
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set current version.");
    } finally {
      setPendingVersionId(null);
    }
  }

  return (
    <div className="space-y-3">
      {error ? (
        <p className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </p>
      ) : null}
      <DatasetVersionHistory
        examples={examples}
        versionRecords={versions}
        currentVersionId={currentVersionId}
        pendingVersionId={pendingVersionId}
        onSetLatest={handleSetLatest}
      />
    </div>
  );
}
