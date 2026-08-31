"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { DatasetVersionRecord } from "@/lib/api/dataset-versions";
import type { ConversationExample, DatasetExample } from "@/types/evaluation";

type VersionedExample = DatasetExample | ConversationExample;

type VersionSummary = {
  id: string;
  label: string;
  createdAt: string;
  rowCount: number;
  deltaAdded: number;
  deltaRemoved: number;
  deltaChanged: number;
  isLatest: boolean;
};

const METADATA_VERSION_ID_KEY = "__datasetVersionId";
const METADATA_VERSION_KEY = "__datasetVersion";
const METADATA_VERSION_LABEL_KEY = "__datasetVersionLabel";

function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value || "-";
  }

  return new Date(parsed).toLocaleString();
}

function parseVersionNumber(versionId: string) {
  const match = versionId.match(/:v(\d+)$/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

function readMetadataString(example: VersionedExample, key: string) {
  const value = example.metadata?.[key];
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function readMetadataNumber(example: VersionedExample, key: string) {
  const value = example.metadata?.[key];
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function readExampleVersionId(example: VersionedExample) {
  return (
    example.versionId ||
    readMetadataString(example, METADATA_VERSION_ID_KEY) ||
    (readMetadataNumber(example, METADATA_VERSION_KEY)
      ? `v${readMetadataNumber(example, METADATA_VERSION_KEY)}`
      : "v1")
  );
}

function readExampleVersionLabel(example: VersionedExample, versionId: string) {
  return readMetadataString(example, METADATA_VERSION_LABEL_KEY) || versionId;
}

function stableExampleFingerprint(example: VersionedExample) {
  if ("turns" in example) {
    return JSON.stringify({
      turns: example.turns.map((turn) => ({
        input: turn.input,
        groundTruth: turn.groundTruth,
        output: turn.output ?? null,
        metadata: turn.metadata ?? {},
      })),
      metadata: example.metadata ?? {},
    });
  }

  return JSON.stringify({
    input: example.input,
    output: example.output ?? null,
    context: example.context ?? null,
    golden: example.goldenOutput ?? example.groundTruth ?? "",
    metadata: example.metadata ?? {},
  });
}

function stableExampleKey(example: VersionedExample) {
  const caseId = readMetadataString(example, "caseId");
  if (caseId) return caseId;
  if ("turns" in example) {
    return example.turns.map((turn) => turn.input).join("\u0000");
  }
  return caseId ?? example.input;
}

function groupByVersion(examples: VersionedExample[]) {
  const byVersion = new Map<string, VersionedExample[]>();

  for (const example of examples) {
    const versionId = readExampleVersionId(example);
    byVersion.set(versionId, [...(byVersion.get(versionId) ?? []), example]);
  }

  return byVersion;
}

function computeDeltas(
  currentRows: VersionedExample[],
  previousRows: VersionedExample[] | null,
) {
  const currentById = new Map(
    currentRows.map((row) => [stableExampleKey(row), row]),
  );
  const previousById = previousRows
    ? new Map(previousRows.map((row) => [stableExampleKey(row), row]))
    : new Map<string, VersionedExample>();

  let deltaAdded = 0;
  let deltaRemoved = 0;
  let deltaChanged = 0;

  for (const [id, row] of currentById.entries()) {
    if (!previousById.has(id)) {
      deltaAdded += 1;
      continue;
    }
    const prev = previousById.get(id)!;
    if (stableExampleFingerprint(prev) !== stableExampleFingerprint(row)) {
      deltaChanged += 1;
    }
  }

  for (const id of previousById.keys()) {
    if (!currentById.has(id)) {
      deltaRemoved += 1;
    }
  }

  return { deltaAdded, deltaRemoved, deltaChanged };
}

function buildVersionSummaries(examples: VersionedExample[]): VersionSummary[] {
  const byVersion = groupByVersion(examples);

  const versions = Array.from(byVersion.entries())
    .map(([versionId, rows]) => {
      const versionNumber = parseVersionNumber(versionId);
      const createdAt =
        rows
          .map((row) => row.createdAt)
          .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ??
        new Date().toISOString();
      const label = versionNumber
        ? `v${versionNumber}`
        : readExampleVersionLabel(rows[0]!, versionId);
      return {
        versionId,
        versionNumber: versionNumber ?? Number.POSITIVE_INFINITY,
        createdAt,
        rows,
        label,
      };
    })
    .sort((a, b) => {
      if (a.versionNumber !== b.versionNumber)
        return a.versionNumber - b.versionNumber;
      return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    });

  const summaries: VersionSummary[] = [];
  for (let index = 0; index < versions.length; index += 1) {
    const current = versions[index]!;
    const previous = index > 0 ? versions[index - 1]! : null;
    const deltas = computeDeltas(current.rows, previous?.rows ?? null);

    summaries.push({
      id: current.versionId,
      label: current.label,
      createdAt: current.createdAt,
      rowCount: current.rows.length,
      ...deltas,
      isLatest: index === versions.length - 1,
    });
  }

  return summaries.reverse();
}

function buildVersionSummariesFromRecords(
  versionRecords: DatasetVersionRecord[],
  examples: VersionedExample[],
  currentVersionId?: string | null,
): VersionSummary[] {
  const byVersion = groupByVersion(examples);
  const sorted = [...versionRecords].sort((left, right) => {
    if (left.versionNumber !== right.versionNumber) {
      return left.versionNumber - right.versionNumber;
    }
    return Date.parse(left.createdAt) - Date.parse(right.createdAt);
  });

  const summaries: VersionSummary[] = [];
  for (let index = 0; index < sorted.length; index += 1) {
    const record = sorted[index]!;
    const rows = byVersion.get(record.id) ?? [];
    const previousRecord = index > 0 ? sorted[index - 1]! : null;
    const previousRows = previousRecord
      ? (byVersion.get(previousRecord.id) ?? [])
      : null;
    const deltas = computeDeltas(rows, previousRows);

    summaries.push({
      id: record.id,
      label: record.label,
      createdAt: record.createdAt,
      rowCount: record.exampleCount,
      ...deltas,
      isLatest: currentVersionId
        ? record.id === currentVersionId
        : index === sorted.length - 1,
    });
  }

  return summaries.reverse();
}

function ChangeBadge({
  label,
  variant,
}: {
  label: string;
  variant: "added" | "removed" | "changed";
}) {
  const className =
    variant === "added"
      ? "rounded-full bg-emerald-100 text-emerald-800"
      : variant === "removed"
        ? "rounded-full bg-rose-100 text-rose-800"
        : "rounded-full bg-amber-100 text-amber-800";

  return <Badge className={className}>{label}</Badge>;
}

export function DatasetVersionHistory({
  examples,
  versionRecords,
  currentVersionId,
  pendingVersionId,
  onSetLatest,
}: {
  examples: VersionedExample[];
  versionRecords?: DatasetVersionRecord[];
  currentVersionId?: string | null;
  pendingVersionId?: string | null;
  onSetLatest?: (versionId: string) => void | Promise<void>;
}) {
  const versions =
    versionRecords && versionRecords.length > 0
      ? buildVersionSummariesFromRecords(versionRecords, examples, currentVersionId)
      : buildVersionSummaries(examples);

  if (versions.length === 0) {
    return (
      <section className="rounded-md border border-gray-200 bg-white px-5 py-10 text-center text-sm text-gray-500">
        No version history available for this dataset.
      </section>
    );
  }

  return (
    <section className="rounded-md border border-gray-200 bg-white">
      <div className="border-b border-gray-200 px-5 py-4">
        <h2 className="text-lg font-semibold text-gray-900">Version history</h2>
        <p className="mt-1 text-sm text-gray-600">
          {versions.length} version(s)
        </p>
      </div>

      <div className="divide-y divide-gray-100">
        {versions.map((version) => (
          <div
            key={version.id}
            className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded bg-gray-100 text-xs font-semibold text-gray-700">
                {version.label}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {version.deltaAdded > 0 ? (
                    <ChangeBadge
                      label={`+ ${version.deltaAdded} row(s) added`}
                      variant="added"
                    />
                  ) : null}
                  {version.deltaRemoved > 0 ? (
                    <ChangeBadge
                      label={`- ${version.deltaRemoved} row(s) removed`}
                      variant="removed"
                    />
                  ) : null}
                  {version.deltaChanged > 0 ? (
                    <ChangeBadge
                      label={`${version.deltaChanged} row(s) changed`}
                      variant="changed"
                    />
                  ) : null}
                  {version.deltaAdded +
                    version.deltaRemoved +
                    version.deltaChanged ===
                  0 ? (
                    <Badge className="rounded-full bg-gray-100 text-gray-700">
                      No changes
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-2 text-sm text-gray-600">
                  {version.rowCount.toLocaleString()} row(s)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600">
              {version.isLatest ? (
                <span className="inline-flex items-center gap-2">
                  <span
                    className="h-2 w-2 rounded-full bg-emerald-500"
                    aria-hidden="true"
                  />
                  Latest
                </span>
              ) : onSetLatest ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pendingVersionId === version.id}
                  onClick={() => onSetLatest(version.id)}
                  data-test="set-dataset-version-latest"
                >
                  {pendingVersionId === version.id ? "Setting…" : "Set as latest"}
                </Button>
              ) : null}
              <span className="whitespace-nowrap">
                {formatTimestamp(version.createdAt)}
              </span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
