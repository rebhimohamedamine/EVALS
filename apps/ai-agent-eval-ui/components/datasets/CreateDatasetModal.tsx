"use client";

import { useMemo, useRef, useState } from "react";
import { FileUp, X } from "lucide-react";

import { DatasetConversationCsvColumnMapper } from "@/components/datasets/DatasetConversationCsvColumnMapper";
import { DatasetCsvColumnMapper } from "@/components/datasets/DatasetCsvColumnMapper";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createConversationDataset, createEvalDataset } from "@/lib/api/evaluation";
import {
  uploadConversationExamplesInBatches,
  type ConversationExampleUploadProgress,
} from "@/lib/conversation-example-upload";
import {
  type ConversationCsvColumnMapping,
  createEmptyConversationCsvColumnMapping,
  isConversationCsvColumnMappingValid,
  mapCsvTableToConversationExamples,
  suggestConversationCsvColumnMapping,
  stampConversationDatasetVersionV1,
} from "@/lib/dataset-conversation-csv";
import {
  type CsvTable,
  type DatasetCsvColumnMapping,
  createEmptyCsvColumnMapping,
  isCsvColumnMappingValid,
  mapCsvTableToDatasetRows,
  readCsvTable,
  suggestCsvColumnMapping,
  stampDatasetVersionV1,
} from "@/lib/dataset-csv";
import {
  type DatasetExampleUploadProgress,
  uploadDatasetExamplesInBatches,
} from "@/lib/dataset-example-upload";
import { cn } from "@/lib/utils";

type DatasetKind = "single-turn" | "multi-turn";

type CreateDatasetModalProps = {
  open: boolean;
  projectId: string;
  datasetKind: DatasetKind;
  onClose: () => void;
  onCreated: (dataset: { id: string; name: string; kind: DatasetKind; rowCount: number }) => void;
};

export function CreateDatasetModal({
  open,
  projectId,
  datasetKind,
  onClose,
  onCreated,
}: CreateDatasetModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [csvTable, setCsvTable] = useState<CsvTable | null>(null);
  const [columnMapping, setColumnMapping] = useState<DatasetCsvColumnMapping>(
    createEmptyCsvColumnMapping(),
  );
  const [conversationColumnMapping, setConversationColumnMapping] =
    useState<ConversationCsvColumnMapping>(createEmptyConversationCsvColumnMapping());
  const [dragActive, setDragActive] = useState(false);
  const [creating, setCreating] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<
    DatasetExampleUploadProgress | ConversationExampleUploadProgress | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  const mappedCsvResult = useMemo(() => {
    if (!csvTable || datasetKind !== "single-turn" || !isCsvColumnMappingValid(columnMapping)) {
      return null;
    }

    return mapCsvTableToDatasetRows(csvTable, columnMapping);
  }, [csvTable, columnMapping, datasetKind]);

  const mappedConversationCsvResult = useMemo(() => {
    if (
      !csvTable ||
      datasetKind !== "multi-turn" ||
      !isConversationCsvColumnMappingValid(conversationColumnMapping)
    ) {
      return null;
    }

    return mapCsvTableToConversationExamples(csvTable, conversationColumnMapping);
  }, [csvTable, conversationColumnMapping, datasetKind]);

  if (!open) return null;

  const mappingReady =
    csvTable === null ||
    (datasetKind === "single-turn"
      ? isCsvColumnMappingValid(columnMapping)
      : isConversationCsvColumnMappingValid(conversationColumnMapping));
  const uploadPercent =
    uploadProgress && uploadProgress.total > 0
      ? Math.round((uploadProgress.uploaded / uploadProgress.total) * 100)
      : 0;

  function resetCsvState() {
    setCsvFileName(null);
    setCsvTable(null);
    setColumnMapping(createEmptyCsvColumnMapping());
    setConversationColumnMapping(createEmptyConversationCsvColumnMapping());
    setUploadProgress(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleClose() {
    if (creating) return;
    setName("");
    setDescription("");
    setError(null);
    resetCsvState();
    onClose();
  }

  async function loadCsvFile(file: File) {
    setError(null);

    try {
      const text = await file.text();
      const table = readCsvTable(text);
      setCsvFileName(file.name);
      setCsvTable(table);
      if (datasetKind === "multi-turn") {
        setConversationColumnMapping(suggestConversationCsvColumnMapping(table.headers));
        setColumnMapping(createEmptyCsvColumnMapping());
      } else {
        setColumnMapping(suggestCsvColumnMapping(table.headers));
        setConversationColumnMapping(createEmptyConversationCsvColumnMapping());
      }
    } catch (parseError) {
      resetCsvState();
      setError(parseError instanceof Error ? parseError.message : "Failed to read CSV.");
    }
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      resetCsvState();
      return;
    }
    await loadCsvFile(file);
  }

  async function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    await loadCsvFile(file);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || !mappingReady) return;

    setCreating(true);
    setError(null);
    setUploadProgress(null);

    try {
      if (datasetKind === "multi-turn") {
        const dataset = await createConversationDataset({
          projectId,
          name: trimmedName,
          description: description.trim(),
          sourceType: "manual",
        });

        let rowCount = 0;

        if (csvTable && mappedConversationCsvResult) {
          const examples = stampConversationDatasetVersionV1(
            dataset.id,
            mappedConversationCsvResult.examples,
          );
          const upload = await uploadConversationExamplesInBatches(dataset.id, examples, {
            onProgress: setUploadProgress,
          });
          rowCount = upload.count;
        }

        onCreated({
          id: dataset.id,
          name: dataset.name,
          kind: "multi-turn",
          rowCount,
        });
        setCreating(false);
        setName("");
        setDescription("");
        setError(null);
        resetCsvState();
        onClose();
        return;
      }

      const dataset = await createEvalDataset({
        projectId,
        name: trimmedName,
        description: description.trim(),
        sourceType: "manual",
      });

      let rowCount = 0;

      if (csvTable && mappedCsvResult) {
        const examples = stampDatasetVersionV1(dataset.id, mappedCsvResult.rows);
        const upload = await uploadDatasetExamplesInBatches(dataset.id, examples, {
          onProgress: setUploadProgress,
        });
        rowCount = upload.count;
      }

      onCreated({
        id: dataset.id,
        name: dataset.name,
        kind: "single-turn",
        rowCount,
      });
      setCreating(false);
      setName("");
      setDescription("");
      setError(null);
      resetCsvState();
      onClose();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Failed to create dataset.");
      setCreating(false);
      setUploadProgress(null);
    }
  }

  const submitLabel = creating ? "Creating..." : "Create dataset";

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-gray-950/30 px-4 pt-16 pb-8 backdrop-blur-sm"
      onClick={handleClose}
      data-test="create-dataset-modal-backdrop"
    >
      <form
        className="flex w-full max-w-3xl flex-col rounded-lg border border-gray-200 bg-white shadow-xl max-h-[min(90vh,880px)]"
        onSubmit={handleSubmit}
        onClick={(event) => event.stopPropagation()}
        data-test="create-dataset-modal"
      >
        <div className="flex items-start justify-between gap-3 border-b border-gray-100 px-5 py-4">
          <h2 className="text-base font-semibold text-gray-950">Create dataset</h2>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            aria-label="Close"
            onClick={handleClose}
            disabled={creating}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">

        {error ? (
          <p
            className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            data-test="create-dataset-error"
          >
            {error}
          </p>
        ) : null}

        {uploadProgress ? (
          <div
            className="mb-3 h-2 rounded-full bg-violet-100"
            data-test="create-dataset-upload-progress"
          >
            <div
              className="h-2 rounded-full bg-[#1F4B4A] transition-all"
              style={{ width: `${uploadPercent}%` }}
            />
          </div>
        ) : null}

        <label className="mb-2 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
          Dataset name
        </label>
        <Input
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="SQL quality cases"
          className="h-9"
          data-test="create-dataset-name"
          disabled={creating}
        />

        <label className="mb-2 mt-4 block text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
          Description
        </label>
        <Input
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Optional description"
          className="h-9"
          data-test="create-dataset-description"
          disabled={creating}
        />

        {datasetKind === "single-turn" || datasetKind === "multi-turn" ? (
          <div className="mt-4 space-y-4">
            <div
              className={cn(
                "rounded-md border border-dashed p-3 transition-colors",
                dragActive ? "border-[#1F4B4A] bg-accent-soft" : "border-gray-200 bg-gray-50",
              )}
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              data-test="create-dataset-csv-dropzone"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                data-test="create-dataset-csv-input"
                onChange={handleFileChange}
                disabled={creating}
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  className="h-8 gap-2 px-3 text-[13px]"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={creating}
                  data-test="create-dataset-csv-button"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  {csvFileName ? csvFileName : "CSV"}
                </Button>
              </div>
            </div>

            {csvTable ? (
              datasetKind === "multi-turn" ? (
                <DatasetConversationCsvColumnMapper
                  table={csvTable}
                  mapping={conversationColumnMapping}
                  onMappingChange={setConversationColumnMapping}
                  disabled={creating}
                  summary={
                    mappedConversationCsvResult
                      ? {
                          conversationCount: mappedConversationCsvResult.conversationCount,
                          turnCount: mappedConversationCsvResult.turnCount,
                        }
                      : null
                  }
                />
              ) : (
                <DatasetCsvColumnMapper
                  table={csvTable}
                  mapping={columnMapping}
                  onMappingChange={setColumnMapping}
                  disabled={creating}
                />
              )
            ) : null}
          </div>
        ) : null}
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-100 bg-white px-5 py-4">
          <Button
            type="button"
            variant="outline"
            className="h-8 px-3 text-[13px]"
            onClick={handleClose}
            disabled={creating}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            className="h-8 px-3 text-[13px]"
            disabled={creating || name.trim().length === 0 || !mappingReady}
            data-test="create-dataset-submit"
          >
            {submitLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}
