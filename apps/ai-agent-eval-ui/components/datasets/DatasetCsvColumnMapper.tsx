"use client";

import { useState } from "react";
import { ArrowRight, ChevronDown, MessageSquare, Plus, Type, X } from "lucide-react";

import {
  DATASET_CSV_FIELDS,
  columnLabel,
  type CsvTable,
  type DatasetCsvColumnMapping,
  type DatasetCsvFieldKey,
} from "@/lib/dataset-csv";
import { cn } from "@/lib/utils";

type DatasetCsvColumnMapperProps = {
  table: CsvTable;
  mapping: DatasetCsvColumnMapping;
  onMappingChange: (mapping: DatasetCsvColumnMapping) => void;
  disabled?: boolean;
};

const MAIN_FIELD_KEYS: Array<Exclude<DatasetCsvFieldKey, "metadata">> = [
  "input",
  "output",
  "goldenOutput",
];

const SINGLE_FIELD_KEYS: Array<Exclude<DatasetCsvFieldKey, "metadata">> = [
  "input",
  "output",
  "goldenOutput",
  "context",
];

const selectClassName =
  "h-full min-w-0 flex-1 bg-transparent text-sm text-gray-900 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50";

function fieldConfig(key: DatasetCsvFieldKey) {
  return DATASET_CSV_FIELDS.find((field) => field.key === key);
}

function clearColumnFromOtherFields(
  next: DatasetCsvColumnMapping,
  columnIndex: number,
  options?: { exceptField?: Exclude<DatasetCsvFieldKey, "metadata">; keepInMetadata?: boolean },
) {
  for (const field of SINGLE_FIELD_KEYS) {
    if (field !== options?.exceptField && next[field] === columnIndex) {
      next[field] = null;
    }
  }
  if (!options?.keepInMetadata) {
    next.metadata = next.metadata.filter((index) => index !== columnIndex);
  }
}

export function DatasetCsvColumnMapper({
  table,
  mapping,
  onMappingChange,
  disabled = false,
}: DatasetCsvColumnMapperProps) {
  const [metadataOpen, setMetadataOpen] = useState(
    mapping.context !== null || mapping.metadata.length > 0,
  );
  const [metadataSlotCount, setMetadataSlotCount] = useState(
    Math.max(mapping.metadata.length, 0),
  );

  const metadataSlots: (number | null)[] = [...mapping.metadata];
  while (metadataSlots.length < metadataSlotCount) {
    metadataSlots.push(null);
  }

  function buildMetadataSlots(): (number | null)[] {
    const slots: (number | null)[] = [...mapping.metadata];
    while (slots.length < metadataSlotCount) {
      slots.push(null);
    }
    return slots;
  }

  function setSingleField(field: Exclude<DatasetCsvFieldKey, "metadata">, columnIndex: number | null) {
    const next: DatasetCsvColumnMapping = {
      ...mapping,
      metadata: [...mapping.metadata],
    };

    next[field] = columnIndex;

    if (columnIndex !== null) {
      clearColumnFromOtherFields(next, columnIndex, { exceptField: field });
    }

    onMappingChange(next);
  }

  function setMetadataSlot(slotIndex: number, columnIndex: number | null) {
    const slots = buildMetadataSlots();
    slots[slotIndex] = columnIndex;

    const next: DatasetCsvColumnMapping = {
      ...mapping,
      metadata: slots.filter((index): index is number => index !== null),
    };

    for (const index of next.metadata) {
      clearColumnFromOtherFields(next, index, { keepInMetadata: true });
    }

    onMappingChange(next);
  }

  function removeMetadataSlot(slotIndex: number) {
    const slots = buildMetadataSlots();
    slots.splice(slotIndex, 1);
    setMetadataSlotCount(Math.max(slots.length, 0));

    onMappingChange({
      ...mapping,
      metadata: slots.filter((index): index is number => index !== null),
    });
  }

  function addMetadataSlot() {
    setMetadataSlotCount((count) => count + 1);
    setMetadataOpen(true);
  }

  return (
    <div className="space-y-4" data-test="csv-column-mapper">
      <p className="text-sm font-medium text-gray-900">Map CSV columns to dataset fields</p>

      <div className="space-y-3">
        {MAIN_FIELD_KEYS.map((fieldKey) => {
          const field = fieldConfig(fieldKey);
          if (!field) return null;

          const selected = mapping[fieldKey];
          const hasLink = selected !== null;

          return (
            <MappingRow
              key={fieldKey}
              table={table}
              fieldKey={fieldKey}
              fieldLabel={field.label}
              required={field.required}
              value={selected}
              disabled={disabled}
              showArrow={hasLink}
              onChange={(columnIndex) => setSingleField(fieldKey, columnIndex)}
            />
          );
        })}
      </div>

      <div className="rounded-lg border border-gray-200">
        <div className="flex items-center gap-2 px-4 py-2">
          <button
            type="button"
            disabled={disabled}
            onClick={() => setMetadataOpen((open) => !open)}
            className="flex min-w-0 flex-1 items-center justify-between py-1 text-left text-sm font-medium text-gray-900 hover:text-[#1F4B4A]"
            data-test="csv-map-metadata-toggle"
          >
            <span>Optional fields (metadata)</span>
            <ChevronDown
              className={cn("h-4 w-4 shrink-0 text-gray-500 transition-transform", metadataOpen && "rotate-180")}
            />
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={addMetadataSlot}
            className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-sm font-medium text-[#1F4B4A] hover:bg-accent-soft"
            data-test="csv-map-metadata-add"
          >
            <Plus className="h-4 w-4" />
            Add
          </button>
        </div>

        {metadataOpen ? (
          <div className="space-y-3 border-t border-gray-100 px-4 py-3" data-test="csv-map-metadata-panel">
            <MappingRow
              table={table}
              fieldKey="context"
              fieldLabel={fieldConfig("context")?.label ?? "Context"}
              required={false}
              value={mapping.context}
              disabled={disabled}
              showArrow={mapping.context !== null}
              onChange={(columnIndex) => setSingleField("context", columnIndex)}
            />

            {metadataSlots.map((columnIndex, slotIndex) => (
              <div key={`metadata-slot-${slotIndex}`} className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <MappingRow
                    table={table}
                    fieldKey="metadata"
                    fieldLabel="Metadata"
                    required={false}
                    value={columnIndex}
                    disabled={disabled}
                    showArrow={columnIndex !== null}
                    slotIndex={slotIndex}
                    onChange={(nextIndex) => setMetadataSlot(slotIndex, nextIndex)}
                  />
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => removeMetadataSlot(slotIndex)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-400 hover:border-gray-300 hover:text-gray-700"
                  aria-label="Remove metadata column"
                  data-test={`csv-map-metadata-remove-${slotIndex}`}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}

          </div>
        ) : null}
      </div>
    </div>
  );
}

type MappingRowProps = {
  table: CsvTable;
  fieldKey: DatasetCsvFieldKey;
  fieldLabel: string;
  required: boolean;
  value: number | null;
  disabled: boolean;
  showArrow: boolean;
  slotIndex?: number;
  onChange: (columnIndex: number | null) => void;
};

function MappingRow({
  table,
  fieldKey,
  fieldLabel,
  required,
  value,
  disabled,
  showArrow,
  slotIndex,
  onChange,
}: MappingRowProps) {
  const selectTestId =
    slotIndex !== undefined
      ? `csv-map-select-metadata-${slotIndex}`
      : `csv-map-select-${fieldKey}`;

  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] items-center gap-x-2"
      data-test={
        slotIndex !== undefined
          ? `csv-map-row-metadata-${slotIndex}`
          : `csv-map-row-${fieldKey}`
      }
    >
      <div className="flex h-10 items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3">
        <Type className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
        <select
          disabled={disabled}
          value={value ?? ""}
          onChange={(event) => {
            const next = event.target.value;
            onChange(next === "" ? null : Number(next));
          }}
          className={selectClassName}
          data-test={selectTestId}
          aria-label={`CSV column for ${fieldLabel}`}
        >
          <option value="">Select column</option>
          {table.headers.map((header, columnIndex) => (
            <option key={`${header}-${columnIndex}`} value={columnIndex}>
              {columnLabel(table.headers, columnIndex)}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center justify-center">
        {showArrow ? (
          <ArrowRight
            className="h-4 w-4 text-[#1F4B4A]"
            data-test={
              slotIndex !== undefined
                ? `csv-map-arrow-metadata-${slotIndex}`
                : `csv-map-arrow-${fieldKey}`
            }
          />
        ) : (
          <span className="text-xs text-gray-300">—</span>
        )}
      </div>

      <div
        className="flex h-10 items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 text-sm font-medium text-gray-900"
        data-test={`csv-map-field-${fieldKey}${slotIndex !== undefined ? `-${slotIndex}` : ""}`}
      >
        <MessageSquare className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
        <span className="truncate">
          {fieldLabel}
          {required ? <span className="text-red-500"> *</span> : null}
        </span>
        {value !== null ? (
          <span
            className="ml-auto truncate text-xs text-violet-700"
            data-test={`csv-map-link-${fieldKey}${slotIndex !== undefined ? `-${value}` : `-${value}`}`}
          >
            {columnLabel(table.headers, value)}
          </span>
        ) : null}
      </div>
    </div>
  );
}
