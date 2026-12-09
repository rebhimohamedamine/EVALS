"use client";

import { useState } from "react";
import { ArrowRight, ChevronDown, MessageSquare, Plus, Type, X } from "lucide-react";

import {
  CONVERSATION_CSV_FIELDS,
  CONVERSATION_CSV_OPTIONAL_FIELDS,
  columnLabel,
  type ConversationCsvColumnMapping,
  type ConversationCsvFieldKey,
  type CsvTable,
} from "@/lib/dataset-conversation-csv";
import { cn } from "@/lib/utils";

type DatasetConversationCsvColumnMapperProps = {
  table: CsvTable;
  mapping: ConversationCsvColumnMapping;
  onMappingChange: (mapping: ConversationCsvColumnMapping) => void;
  disabled?: boolean;
  summary?: { conversationCount: number; turnCount: number } | null;
};

const MAIN_FIELD_KEYS = CONVERSATION_CSV_FIELDS.map((field) => field.key);

const SINGLE_FIELD_KEYS: Array<Exclude<ConversationCsvFieldKey, "metadata">> = [
  "conversationId",
  "turnIndex",
  "input",
  "groundTruth",
  "output",
];

const selectClassName =
  "h-full min-w-0 flex-1 bg-transparent text-sm text-gray-900 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50";

function fieldConfig(key: ConversationCsvFieldKey) {
  return (
    CONVERSATION_CSV_FIELDS.find((field) => field.key === key) ??
    CONVERSATION_CSV_OPTIONAL_FIELDS.find((field) => field.key === key)
  );
}

function clearColumnFromOtherFields(
  next: ConversationCsvColumnMapping,
  columnIndex: number,
  options?: {
    exceptField?: Exclude<ConversationCsvFieldKey, "metadata">;
    keepInMetadata?: boolean;
  },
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

export function DatasetConversationCsvColumnMapper({
  table,
  mapping,
  onMappingChange,
  disabled = false,
  summary = null,
}: DatasetConversationCsvColumnMapperProps) {
  const [optionalOpen, setOptionalOpen] = useState(
    mapping.conversationId !== null ||
      mapping.turnIndex !== null ||
      mapping.metadata.length > 0,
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

  function setSingleField(
    field: Exclude<ConversationCsvFieldKey, "metadata">,
    columnIndex: number | null,
  ) {
    const next: ConversationCsvColumnMapping = {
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

    const next: ConversationCsvColumnMapping = {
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
    setOptionalOpen(true);
  }

  return (
    <div className="space-y-4" data-test="conversation-csv-column-mapper">
      <div className="space-y-1">
        <p className="text-sm font-medium text-gray-900">Map CSV columns to conversation turns</p>
        <p className="text-xs text-gray-500">
          One CSV row per turn. Use Conversation ID to group rows into multi-turn conversations.
        </p>
        {summary ? (
          <p className="text-xs font-medium text-[#1F4B4A]" data-test="conversation-csv-summary">
            {summary.conversationCount} conversation(s) · {summary.turnCount} turn(s)
          </p>
        ) : null}
      </div>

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
            onClick={() => setOptionalOpen((open) => !open)}
            className="flex min-w-0 flex-1 items-center justify-between py-1 text-left text-sm font-medium text-gray-900 hover:text-[#1F4B4A]"
            data-test="conversation-csv-optional-toggle"
          >
            <span>Optional fields (grouping & metadata)</span>
            <ChevronDown
              className={cn(
                "h-4 w-4 shrink-0 text-gray-500 transition-transform",
                optionalOpen && "rotate-180",
              )}
            />
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={addMetadataSlot}
            className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-sm font-medium text-[#1F4B4A] hover:bg-accent-soft"
            data-test="conversation-csv-metadata-add"
          >
            <Plus className="h-4 w-4" />
            Add metadata
          </button>
        </div>

        {optionalOpen ? (
          <div
            className="space-y-3 border-t border-gray-100 px-4 py-3"
            data-test="conversation-csv-optional-panel"
          >
            <MappingRow
              table={table}
              fieldKey="conversationId"
              fieldLabel={fieldConfig("conversationId")?.label ?? "Conversation ID"}
              required={false}
              value={mapping.conversationId}
              disabled={disabled}
              showArrow={mapping.conversationId !== null}
              onChange={(columnIndex) => setSingleField("conversationId", columnIndex)}
            />
            <MappingRow
              table={table}
              fieldKey="turnIndex"
              fieldLabel={fieldConfig("turnIndex")?.label ?? "Turn"}
              required={false}
              value={mapping.turnIndex}
              disabled={disabled}
              showArrow={mapping.turnIndex !== null}
              onChange={(columnIndex) => setSingleField("turnIndex", columnIndex)}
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
                  data-test={`conversation-csv-metadata-remove-${slotIndex}`}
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
  fieldKey: ConversationCsvFieldKey;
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
      ? `conversation-csv-select-metadata-${slotIndex}`
      : `conversation-csv-select-${fieldKey}`;

  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] items-center gap-x-2"
      data-test={
        slotIndex !== undefined
          ? `conversation-csv-row-metadata-${slotIndex}`
          : `conversation-csv-row-${fieldKey}`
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
                ? `conversation-csv-arrow-metadata-${slotIndex}`
                : `conversation-csv-arrow-${fieldKey}`
            }
          />
        ) : (
          <span className="text-xs text-gray-300">—</span>
        )}
      </div>

      <div
        className="flex h-10 items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 text-sm font-medium text-gray-900"
        data-test={`conversation-csv-field-${fieldKey}${slotIndex !== undefined ? `-${slotIndex}` : ""}`}
      >
        <MessageSquare className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
        <span className="truncate">
          {fieldLabel}
          {required ? <span className="text-red-500"> *</span> : null}
        </span>
        {value !== null ? (
          <span
            className="ml-auto truncate text-xs text-violet-700"
            data-test={`conversation-csv-link-${fieldKey}-${value}`}
          >
            {columnLabel(table.headers, value)}
          </span>
        ) : null}
      </div>
    </div>
  );
}
