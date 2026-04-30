"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { ConversationExample, DatasetExample } from "@/types/evaluation";

const DEFAULT_API_BASE_URL = "http://localhost:4097";
const DATASET_VERSION_KEY = "__datasetVersion";
const DATASET_VERSION_ID_KEY = "__datasetVersionId";
const DATASET_VERSION_LABEL_KEY = "__datasetVersionLabel";

function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value || "-";
  }

  return new Date(parsed).toLocaleString();
}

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
  const rawBase = configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL;
  const trimmed = rawBase.replace(/\/+$/, "");

  return trimmed.endsWith("/dashboard") ? trimmed.slice(0, -"/dashboard".length) : trimmed;
}

function readVersionNumber(example: DatasetExample) {
  const raw = example.metadata?.[DATASET_VERSION_KEY];
  const parsed = typeof raw === "number" ? raw : Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;

  const versionId = example.versionId ?? (typeof example.metadata?.[DATASET_VERSION_ID_KEY] === "string"
    ? example.metadata[DATASET_VERSION_ID_KEY]
    : "");
  const match = versionId.match(/:v(\d+)$/);
  return match ? Number(match[1]) : 1;
}

function latestVersionExamples(examples: DatasetExample[]) {
  const latestVersion = Math.max(0, ...examples.map(readVersionNumber));
  return examples.filter((example) => readVersionNumber(example) === latestVersion);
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
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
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
      if (!parsedMetadata || typeof parsedMetadata !== "object" || Array.isArray(parsedMetadata)) {
        throw new Error("Metadata must be a JSON object.");
      }

      const nextVersion = Math.max(0, ...rows.map(readVersionNumber)) + 1;
      const nextVersionId = `${selected.datasetId}:v${nextVersion}`;
      const nextRows = rows.map((row) => {
        const edited = row.id === selected.id;
        const metadata = edited ? parsedMetadata as Record<string, unknown> : row.metadata;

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
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ examples: nextRows }),
        },
      );

      if (!response.ok) {
        throw new Error(await response.text());
      }

      const payload = await response.json() as { examples?: DatasetExample[] };
      const savedRows = payload.examples ?? [];
      if (savedRows.length > 0) {
        setRows(savedRows);
        const editedSavedRow = savedRows.find((row) => row.input === inputDraft) ?? savedRows[0]!;
        selectRow(editedSavedRow);
      }
      setSaveState("saved");
      setSaveMessage(`Saved ${nextVersionId}`);
    } catch (error) {
      setSaveState("error");
      setSaveMessage(error instanceof Error ? error.message : "Failed to save changes.");
    }
  }

  return (
    <div className="relative">
      <section className="overflow-hidden rounded-md border border-gray-200 bg-white">
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          <p className="text-xs text-gray-500">{rows.length.toLocaleString()} example(s)</p>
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
                  className={cn("cursor-pointer", selectedId === example.id ? "bg-gray-50" : null)}
                  onClick={() => selectRow(example)}
                >
                  <TableCell className="max-w-[360px] px-3 py-2 text-xs text-gray-800">
                    <span className="block truncate" title={example.input}>{example.input}</span>
                  </TableCell>
                  <TableCell className="max-w-[260px] px-3 py-2 text-xs text-gray-700">
                    <span className="block truncate" title={formatJson(example.output)}>
                      {formatInlineValue(example.output)}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-[320px] px-3 py-2 text-xs text-gray-700">
                    <span className="block truncate" title={example.goldenOutput}>{example.goldenOutput || "-"}</span>
                  </TableCell>
                  <TableCell className="px-3 py-2 text-right text-xs text-gray-600">
                    {metadataKeyCount(example.metadata)} key(s)
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={4} className="h-24 text-center text-sm text-gray-500">
                  No examples were found for this dataset.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </section>

      {selected ? (
        <aside className="fixed inset-y-0 right-0 z-40 flex w-full max-w-xl flex-col border-l border-gray-200 bg-white shadow-xl">
          <div className="flex items-start justify-between border-b border-gray-200 px-5 py-4">
            <div className="min-w-0">
              <h3 className="truncate text-base font-semibold text-gray-900">Edit dataset row</h3>
              <p className="mt-1 text-xs text-gray-500">
                Saving creates a new dataset version.
              </p>
            </div>
            <Button type="button" variant="ghost" size="icon" onClick={() => setSelectedId(null)} aria-label="Close row editor">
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
            <EditableSection title={`Metadata (${metadataKeyCount(selected.metadata)} key(s))`}>
              <textarea
                value={metadataDraft}
                onChange={(event) => setMetadataDraft(event.target.value)}
                className="min-h-56 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
              />
            </EditableSection>
          </div>

          <div className="border-t border-gray-200 px-5 py-4">
            {saveMessage ? (
              <p className={cn("mb-3 text-sm", saveState === "error" ? "text-red-600" : "text-emerald-700")}>
                {saveMessage}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => selectRow(selected)}>
                Reset
              </Button>
              <Button type="button" onClick={saveNewVersion} disabled={saveState === "saving"}>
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
  return (
    <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="border-b border-gray-200 px-5 py-4">
        <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
        <p className="mt-1 text-sm text-gray-600">{examples.length.toLocaleString()} conversation example(s)</p>
      </div>

      <div className="space-y-4 px-5 py-5">
        {examples.length > 0 ? (
          examples.map((example, exampleIndex) => {
            const caseId = readMetadataText(example.metadata, ["caseId"]);

            return (
              <article key={example.id} className="rounded-xl border border-gray-200 bg-gray-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900">Conversation {exampleIndex + 1}</h3>
                    <p className="mt-1 text-xs text-gray-500">{formatTimestamp(example.createdAt)}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {caseId ? <Badge className="rounded-full bg-gray-100 text-gray-700">{caseId}</Badge> : null}
                    <Badge className="rounded-full bg-violet-100 text-violet-700">
                      {example.turns.length} turns
                    </Badge>
                  </div>
                </div>

                <div className="mt-4 space-y-3">
                  {example.turns.map((turn, turnIndex) => (
                    <div key={`${example.id}-${turnIndex}`} className="rounded-lg border border-gray-200 bg-white p-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Turn {turnIndex + 1}</p>
                      <div className="mt-3 grid gap-3 lg:grid-cols-2">
                        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">User message</p>
                          <p className="mt-2 text-sm leading-6 text-gray-900">{turn.userMessage}</p>
                        </div>
                        <div className="rounded-lg border border-gray-200 bg-white p-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Golden response</p>
                          <p className="mt-2 text-sm leading-6 text-gray-700">{turn.goldenResponse || "-"}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            );
          })
        ) : (
          <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">
            No conversation examples were found for this dataset.
          </div>
        )}
      </div>
    </section>
  );
}
