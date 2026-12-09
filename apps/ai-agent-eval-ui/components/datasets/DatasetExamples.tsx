"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { withAuthHeaders } from "@/lib/api/auth-headers";
import { cn } from "@/lib/utils";
import { ConversationExample, DatasetExample } from "@/types/evaluation";

const DEFAULT_API_BASE_URL = "http://localhost:4097";
const DATASET_VERSION_KEY = "__datasetVersion";
const DATASET_VERSION_ID_KEY = "__datasetVersionId";
const DATASET_VERSION_LABEL_KEY = "__datasetVersionLabel";

function readMetadataText(metadata: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return null;
}

function formatJson(value: unknown) {
  if (value === undefined || value === null || value === "") {
    return "-";
  }

  if (typeof value === "string") {
    return value;
  }

  return JSON.stringify(value, null, 2);
}

function formatInlineValue(value: unknown) {
  const formatted = formatJson(value);
  return formatted.length > 96 ? `${formatted.slice(0, 93)}...` : formatted;
}

function getApiBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_EVALS_API_BASE_URL?.trim();
  const rawBase =
    configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL;
  const trimmed = rawBase.replace(/\/+$/, "");

  return trimmed.endsWith("/dashboard")
    ? trimmed.slice(0, -"/dashboard".length)
    : trimmed;
}

function readVersionNumber(example: DatasetExample) {
  const raw = example.metadata?.[DATASET_VERSION_KEY];
  const parsed = typeof raw === "number" ? raw : Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;

  const versionId =
    example.versionId ??
    (typeof example.metadata?.[DATASET_VERSION_ID_KEY] === "string"
      ? example.metadata[DATASET_VERSION_ID_KEY]
      : "");
  const match = versionId.match(/:v(\d+)$/);
  return match ? Number(match[1]) : 1;
}

function readConversationVersionNumber(example: ConversationExample) {
  const raw = example.metadata?.[DATASET_VERSION_KEY];
  const parsed = typeof raw === "number" ? raw : Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;

  const versionId =
    example.versionId ??
    (typeof example.metadata?.[DATASET_VERSION_ID_KEY] === "string"
      ? example.metadata[DATASET_VERSION_ID_KEY]
      : "");
  const match = versionId.match(/:v(\d+)$/);
  return match ? Number(match[1]) : 1;
}

function latestVersionExamples(examples: DatasetExample[]) {
  const latestVersion = Math.max(0, ...examples.map(readVersionNumber));
  return examples.filter(
    (example) => readVersionNumber(example) === latestVersion,
  );
}

function latestConversationExamples(examples: ConversationExample[]) {
  const latestVersion = Math.max(
    0,
    ...examples.map(readConversationVersionNumber),
  );
  return examples.filter(
    (example) => readConversationVersionNumber(example) === latestVersion,
  );
}

function parseJsonField(value: string, fieldName: string) {
  const trimmed = value.trim();
  if (!trimmed) return {};

  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    throw new Error(`${fieldName} must be valid JSON.`);
  }
}

function parseOutputField(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function metadataKeyCount(metadata: Record<string, unknown>) {
  return Object.keys(metadata).length;
}

function parseConversationTurnsField(
  value: string,
): ConversationExample["turns"] {
  const parsed = parseJsonField(value, "Turns");
  if (!Array.isArray(parsed)) {
    throw new Error("Turns must be a JSON array.");
  }

  return parsed.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`Turns[${index}] must be a JSON object.`);
    }

    const record = item as Record<string, unknown>;
    const input = typeof record.input === "string" ? record.input.trim() : "";
    const groundTruth =
      typeof record.groundTruth === "string" ? record.groundTruth.trim() : "";
    if (!input) throw new Error(`Turns[${index}].input is required.`);
    if (!groundTruth) {
      throw new Error(`Turns[${index}].groundTruth is required.`);
    }

    const metadata = record.metadata;
    if (
      metadata !== undefined &&
      (!metadata || typeof metadata !== "object" || Array.isArray(metadata))
    ) {
      throw new Error(`Turns[${index}].metadata must be a JSON object.`);
    }

    return {
      input,
      groundTruth,
      output: record.output ?? null,
      ...(metadata !== undefined
        ? { metadata: metadata as Record<string, unknown> }
        : {}),
    };
  });
}

function EditableSection({
  title,
  children,
  defaultOpen = false,
}: {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details className="border-b border-gray-200" open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm font-semibold text-gray-900">
        <span>{title}</span>
        <ChevronRight className="h-4 w-4 text-gray-400 transition-transform [[open]_&]:rotate-90" />
      </summary>
      <div className="px-5 pb-5">{children}</div>
    </details>
  );
}

export function SingleTurnExamplesTable({
  title,
  examples,
}: {
  title: string;
  examples: DatasetExample[];
}) {
  const [rows, setRows] = useState(() => latestVersionExamples(examples));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inputDraft, setInputDraft] = useState("");
  const [outputDraft, setOutputDraft] = useState("");
  const [groundTruthDraft, setGroundTruthDraft] = useState("");
  const [metadataDraft, setMetadataDraft] = useState("");
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [saveMessage, setSaveMessage] = useState("");

  const selected = useMemo(
    () => rows.find((example) => example.id === selectedId) ?? null,
    [rows, selectedId],
  );

  function selectRow(example: DatasetExample) {
    setSelectedId(example.id);
    setInputDraft(example.input);
    setOutputDraft(
      example.output === null || example.output === undefined
        ? ""
        : typeof example.output === "string"
          ? example.output
          : JSON.stringify(example.output, null, 2),
    );
    setGroundTruthDraft(example.goldenOutput);
    setMetadataDraft(JSON.stringify(example.metadata, null, 2));
    setSaveState("idle");
    setSaveMessage("");
  }

  async function saveNewVersion() {
    if (!selected) return;

    setSaveState("saving");
    setSaveMessage("");

    try {
      const parsedOutput = parseOutputField(outputDraft);
      const parsedMetadata = parseJsonField(metadataDraft, "Metadata");
      if (
        !parsedMetadata ||
        typeof parsedMetadata !== "object" ||
        Array.isArray(parsedMetadata)
      ) {
        throw new Error("Metadata must be a JSON object.");
      }

      const nextVersion = Math.max(0, ...rows.map(readVersionNumber)) + 1;
      const nextVersionId = `${selected.datasetId}:v${nextVersion}`;
      const nextRows = rows.map((row) => {
        const edited = row.id === selected.id;
        const metadata = edited
          ? (parsedMetadata as Record<string, unknown>)
          : row.metadata;

        return {
          input: edited ? inputDraft : row.input,
          output: edited ? parsedOutput : row.output,
          context: row.context ?? undefined,
          groundTruth: edited ? groundTruthDraft : row.goldenOutput,
          goldenOutput: edited ? groundTruthDraft : row.goldenOutput,
          versionId: nextVersionId,
          metadata: {
            ...metadata,
            [DATASET_VERSION_KEY]: nextVersion,
            [DATASET_VERSION_ID_KEY]: nextVersionId,
            [DATASET_VERSION_LABEL_KEY]: "manual",
          },
        };
      });

      const response = await fetch(
        `${getApiBaseUrl()}/evaluation/datasets/${encodeURIComponent(selected.datasetId)}/examples`,
        {
          method: "POST",
          credentials: "include",
          headers: withAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ examples: nextRows }),
        },
      );

      if (!response.ok) {
        throw new Error(await response.text());
      }

      const payload = (await response.json()) as {
        examples?: DatasetExample[];
      };
      const savedRows = payload.examples ?? [];
      if (savedRows.length > 0) {
        setRows(savedRows);
        const editedSavedRow =
          savedRows.find((row) => row.input === inputDraft) ?? savedRows[0]!;
        selectRow(editedSavedRow);
      }
      setSaveState("saved");
      setSaveMessage(`Saved ${nextVersionId}`);
    } catch (error) {
      setSaveState("error");
      setSaveMessage(
        error instanceof Error ? error.message : "Failed to save changes.",
      );
    }
  }

  return (
    <div className="relative">
      <section className="overflow-hidden rounded-md border border-gray-200 bg-white">
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          <p className="text-xs text-gray-500">
            {rows.length.toLocaleString()} example(s)
          </p>
        </div>

        <Table>
          <TableHeader>
            <TableRow className="hover:bg-white">
              <TableHead className="h-9 px-3">Input</TableHead>
              <TableHead className="h-9 px-3">Output</TableHead>
              <TableHead className="h-9 px-3">Ground truth</TableHead>
              <TableHead className="h-9 px-3 text-right">Metadata</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length > 0 ? (
              rows.map((example) => (
                <TableRow
                  key={example.id}
                  className={cn(
                    "cursor-pointer",
                    selectedId === example.id ? "bg-gray-50" : null,
                  )}
                  onClick={() => selectRow(example)}
                >
                  <TableCell className="max-w-[360px] px-3 py-2 text-xs text-gray-800">
                    <span className="block truncate" title={example.input}>
                      {example.input}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-[260px] px-3 py-2 text-xs text-gray-700">
                    <span
                      className="block truncate"
                      title={formatJson(example.output)}
                    >
                      {formatInlineValue(example.output)}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-[320px] px-3 py-2 text-xs text-gray-700">
                    <span
                      className="block truncate"
                      title={example.goldenOutput}
                    >
                      {example.goldenOutput || "-"}
                    </span>
                  </TableCell>
                  <TableCell className="px-3 py-2 text-right text-xs text-gray-600">
                    {metadataKeyCount(example.metadata)} key(s)
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={4}
                  className="h-24 text-center text-sm text-gray-500"
                >
                  No examples were found for this dataset.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </section>

      {selected ? (
        <aside className="fixed inset-y-0 right-[var(--evi-dock-width,36px)] z-40 flex w-full max-w-xl flex-col border-l border-gray-200 bg-white shadow-xl">
          <div className="flex items-start justify-between border-b border-gray-200 px-5 py-4">
            <div className="min-w-0">
              <h3 className="truncate text-base font-semibold text-gray-900">
                Edit dataset row
              </h3>
              <p className="mt-1 text-xs text-gray-500">
                Saving creates a new dataset version.
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setSelectedId(null)}
              aria-label="Close row editor"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <EditableSection title="Input" defaultOpen>
              <textarea
                value={inputDraft}
                onChange={(event) => setInputDraft(event.target.value)}
                className="min-h-32 w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
              />
            </EditableSection>
            <EditableSection title="Generated Output">
              <textarea
                value={outputDraft}
                onChange={(event) => setOutputDraft(event.target.value)}
                placeholder="JSON value, string, number, object, array, or empty for null"
                className="min-h-32 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
              />
            </EditableSection>
            <EditableSection title="Ground Truth">
              <textarea
                value={groundTruthDraft}
                onChange={(event) => setGroundTruthDraft(event.target.value)}
                className="min-h-32 w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
              />
            </EditableSection>
            <EditableSection
              title={`Metadata (${metadataKeyCount(selected.metadata)} key(s))`}
            >
              <textarea
                value={metadataDraft}
                onChange={(event) => setMetadataDraft(event.target.value)}
                className="min-h-56 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
              />
            </EditableSection>
          </div>

          <div className="border-t border-gray-200 px-5 py-4">
            {saveMessage ? (
              <p
                className={cn(
                  "mb-3 text-sm",
                  saveState === "error" ? "text-red-600" : "text-emerald-700",
                )}
              >
                {saveMessage}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => selectRow(selected)}
              >
                Reset
              </Button>
              <Button
                type="button"
                onClick={saveNewVersion}
                disabled={saveState === "saving"}
              >
                {saveState === "saving" ? "Saving..." : "Save new version"}
              </Button>
            </div>
          </div>
        </aside>
      ) : null}
    </div>
  );
}

export function ConversationExamplesList({
  title,
  examples,
}: {
  title: string;
  examples: ConversationExample[];
}) {
  const [rows, setRows] = useState(() => latestConversationExamples(examples));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [turnsDraft, setTurnsDraft] = useState("");
  const [metadataDraft, setMetadataDraft] = useState("");
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [saveMessage, setSaveMessage] = useState("");

  const selected = useMemo(
    () => rows.find((example) => example.id === selectedId) ?? null,
    [rows, selectedId],
  );

  function selectRow(example: ConversationExample) {
    setSelectedId(example.id);
    setTurnsDraft(JSON.stringify(example.turns, null, 2));
    setMetadataDraft(JSON.stringify(example.metadata, null, 2));
    setSaveState("idle");
    setSaveMessage("");
  }

  async function saveNewVersion() {
    if (!selected) return;

    setSaveState("saving");
    setSaveMessage("");

    try {
      const parsedTurns = parseConversationTurnsField(turnsDraft);
      const parsedMetadata = parseJsonField(metadataDraft, "Metadata");
      if (
        !parsedMetadata ||
        typeof parsedMetadata !== "object" ||
        Array.isArray(parsedMetadata)
      ) {
        throw new Error("Metadata must be a JSON object.");
      }

      const nextVersion =
        Math.max(0, ...rows.map(readConversationVersionNumber)) + 1;
      const nextVersionId = `${selected.datasetId}:v${nextVersion}`;
      const nextRows = rows.map((row) => {
        const edited = row.id === selected.id;
        const metadata = edited
          ? (parsedMetadata as Record<string, unknown>)
          : row.metadata;

        return {
          turns: edited ? parsedTurns : row.turns,
          versionId: nextVersionId,
          metadata: {
            ...metadata,
            [DATASET_VERSION_KEY]: nextVersion,
            [DATASET_VERSION_ID_KEY]: nextVersionId,
            [DATASET_VERSION_LABEL_KEY]: "manual",
          },
        };
      });

      const response = await fetch(
        `${getApiBaseUrl()}/evaluation/conversations/datasets/${encodeURIComponent(selected.datasetId)}/examples`,
        {
          method: "POST",
          credentials: "include",
          headers: withAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ examples: nextRows }),
        },
      );

      if (!response.ok) {
        throw new Error(await response.text());
      }

      const payload = (await response.json()) as {
        examples?: ConversationExample[];
      };
      const savedRows = payload.examples ?? [];
      if (savedRows.length > 0) {
        setRows(savedRows);
        const editedSavedRow =
          savedRows.find((row) => {
            const rowCaseId = readMetadataText(row.metadata, ["caseId"]);
            const selectedCaseId = readMetadataText(selected.metadata, [
              "caseId",
            ]);
            return rowCaseId && rowCaseId === selectedCaseId;
          }) ?? savedRows[0]!;
        selectRow(editedSavedRow);
      }
      setSaveState("saved");
      setSaveMessage(`Saved ${nextVersionId}`);
    } catch (error) {
      setSaveState("error");
      setSaveMessage(
        error instanceof Error ? error.message : "Failed to save changes.",
      );
    }
  }

  return (
    <div className="relative">
      <section className="overflow-hidden rounded-md border border-gray-200 bg-white">
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          <p className="text-xs text-gray-500">
            {rows.length.toLocaleString()} conversation example(s)
          </p>
        </div>

        <Table>
          <TableHeader>
            <TableRow className="hover:bg-white">
              <TableHead className="h-9 px-3">Input</TableHead>
              <TableHead className="h-9 px-3">Output</TableHead>
              <TableHead className="h-9 px-3">Ground truth</TableHead>
              <TableHead className="h-9 px-3 text-right">Metadata</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length > 0 ? (
              rows.map((example) => {
                const firstTurn = example.turns[0];
                const outputs = example.turns
                  .map((turn) => turn.output)
                  .filter((output) => output !== undefined && output !== null);
                const caseId = readMetadataText(example.metadata, ["caseId"]);

                return (
                  <TableRow
                    key={example.id}
                    className={cn(
                      "cursor-pointer",
                      selectedId === example.id ? "bg-gray-50" : null,
                    )}
                    onClick={() => selectRow(example)}
                  >
                    <TableCell className="max-w-[360px] px-3 py-2 text-xs text-gray-800">
                      <span
                        className="block truncate"
                        title={firstTurn?.input ?? ""}
                      >
                        {firstTurn?.input ?? "-"}
                      </span>
                      <span className="mt-1 block text-[11px] text-gray-500">
                        {caseId ?? "conversation"} · {example.turns.length}{" "}
                        turn(s)
                      </span>
                    </TableCell>
                    <TableCell className="max-w-[260px] px-3 py-2 text-xs text-gray-700">
                      <span
                        className="block truncate"
                        title={formatJson(outputs.length > 0 ? outputs : null)}
                      >
                        {outputs.length > 0 ? formatInlineValue(outputs) : "-"}
                      </span>
                    </TableCell>
                    <TableCell className="max-w-[320px] px-3 py-2 text-xs text-gray-700">
                      <span
                        className="block truncate"
                        title={firstTurn?.groundTruth ?? ""}
                      >
                        {firstTurn?.groundTruth || "-"}
                      </span>
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right text-xs text-gray-600">
                      {metadataKeyCount(example.metadata)} key(s)
                    </TableCell>
                  </TableRow>
                );
              })
            ) : (
              <TableRow>
                <TableCell
                  colSpan={4}
                  className="h-24 text-center text-sm text-gray-500"
                >
                  No conversation examples were found for this dataset.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </section>

      {selected ? (
        <aside className="fixed inset-y-0 right-[var(--evi-dock-width,36px)] z-40 flex w-full max-w-2xl flex-col border-l border-gray-200 bg-white shadow-xl">
          <div className="flex items-start justify-between border-b border-gray-200 px-5 py-4">
            <div className="min-w-0">
              <h3 className="truncate text-base font-semibold text-gray-900">
                Edit conversation row
              </h3>
              <p className="mt-1 text-xs text-gray-500">
                Saving creates a new dataset version.
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setSelectedId(null)}
              aria-label="Close row editor"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <EditableSection title="Turns" defaultOpen>
              <textarea
                value={turnsDraft}
                onChange={(event) => setTurnsDraft(event.target.value)}
                className="min-h-[28rem] w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
              />
            </EditableSection>
            <EditableSection
              title={`Metadata (${metadataKeyCount(selected.metadata)} key(s))`}
            >
              <textarea
                value={metadataDraft}
                onChange={(event) => setMetadataDraft(event.target.value)}
                className="min-h-56 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
              />
            </EditableSection>
          </div>

          <div className="border-t border-gray-200 px-5 py-4">
            {saveMessage ? (
              <p
                className={cn(
                  "mb-3 text-sm",
                  saveState === "error" ? "text-red-600" : "text-emerald-700",
                )}
              >
                {saveMessage}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => selectRow(selected)}
              >
                Reset
              </Button>
              <Button
                type="button"
                onClick={saveNewVersion}
                disabled={saveState === "saving"}
              >
                {saveState === "saving" ? "Saving..." : "Save new version"}
              </Button>
            </div>
          </div>
        </aside>
      ) : null}
    </div>
  );
}
