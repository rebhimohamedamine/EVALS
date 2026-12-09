import {
  columnLabel,
  type CsvTable,
} from "@/lib/dataset-csv";

export const CONVERSATION_CSV_FIELDS = [
  { key: "input", label: "User message", required: true, multiple: false },
  { key: "groundTruth", label: "Golden response", required: true, multiple: false },
  { key: "output", label: "Agent output", required: false, multiple: false },
] as const;

export const CONVERSATION_CSV_OPTIONAL_FIELDS = [
  { key: "conversationId", label: "Conversation ID", required: false, multiple: false },
  { key: "turnIndex", label: "Turn", required: false, multiple: false },
  { key: "metadata", label: "Metadata", required: false, multiple: true },
] as const;

export type ConversationCsvFieldKey =
  | (typeof CONVERSATION_CSV_FIELDS)[number]["key"]
  | (typeof CONVERSATION_CSV_OPTIONAL_FIELDS)[number]["key"];

export type ConversationCsvColumnMapping = {
  conversationId: number | null;
  turnIndex: number | null;
  input: number | null;
  groundTruth: number | null;
  output: number | null;
  metadata: number[];
};

export type ParsedConversationTurn = {
  input: string;
  groundTruth: string;
  output?: unknown;
  metadata?: Record<string, unknown>;
};

export type ParsedConversationExample = {
  turns: ParsedConversationTurn[];
  metadata?: Record<string, unknown>;
};

export type ParseConversationCsvResult = {
  examples: ParsedConversationExample[];
  conversationCount: number;
  turnCount: number;
  warnings: string[];
};

const SINGLE_FIELD_KEYS: Array<
  Exclude<ConversationCsvFieldKey, "metadata">
> = ["conversationId", "turnIndex", "input", "groundTruth", "output"];

export function createEmptyConversationCsvColumnMapping(): ConversationCsvColumnMapping {
  return {
    conversationId: null,
    turnIndex: null,
    input: null,
    groundTruth: null,
    output: null,
    metadata: [],
  };
}

function normalizeHeader(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, "_");
}

export function suggestConversationCsvColumnMapping(
  headers: string[],
): ConversationCsvColumnMapping {
  const mapping = createEmptyConversationCsvColumnMapping();
  const normalized = headers.map((header) => normalizeHeader(header));

  for (let index = 0; index < normalized.length; index += 1) {
    const header = normalized[index];
    if (
      (header === "conversation_id" ||
        header === "conversationid" ||
        header === "case_id" ||
        header === "#") &&
      mapping.conversationId === null
    ) {
      mapping.conversationId = index;
    }
    if (
      (header === "turn" || header === "turn_index" || header === "turnindex") &&
      mapping.turnIndex === null
    ) {
      mapping.turnIndex = index;
    }
    if (
      (header === "input" ||
        header === "user_message" ||
        header === "user_input" ||
        header === "question") &&
      mapping.input === null
    ) {
      mapping.input = index;
    }
    if (
      (header === "ground_truth" ||
        header === "groundtruth" ||
        header === "golden_response" ||
        header === "expected_output" ||
        header === "answer") &&
      mapping.groundTruth === null
    ) {
      mapping.groundTruth = index;
    }
    if (
      (header === "output" ||
        header === "agent_output" ||
        header === "agent_response" ||
        header === "predicted") &&
      mapping.output === null
    ) {
      mapping.output = index;
    }
    if (header === "metadata" && !mapping.metadata.includes(index)) {
      mapping.metadata.push(index);
    }
  }

  return mapping;
}

function parseOutputValue(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  if (
    trimmed.startsWith("{") ||
    trimmed.startsWith("[") ||
    trimmed === "true" ||
    trimmed === "false"
  ) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return trimmed;
    }
  }

  return trimmed;
}

function parseMetadataCellValue(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return trimmed;
    }
  }

  return trimmed;
}

function metadataKeyForHeader(header: string, columnIndex: number) {
  const trimmed = header.trim();
  return trimmed.length > 0 ? trimmed : `column_${columnIndex + 1}`;
}

function readMappedCell(row: string[], columnIndex: number | null): string {
  if (columnIndex === null || columnIndex < 0) return "";
  return row[columnIndex]?.trim() ?? "";
}

export function isConversationCsvColumnMappingValid(mapping: ConversationCsvColumnMapping): boolean {
  return mapping.input !== null && mapping.groundTruth !== null;
}

type ParsedTurnRow = {
  conversationKey: string;
  turnOrder: number;
  input: string;
  groundTruth: string;
  output?: unknown;
  turnMetadata?: Record<string, unknown>;
  rowNumber: number;
};

export function mapCsvTableToConversationExamples(
  table: CsvTable,
  mapping: ConversationCsvColumnMapping,
): ParseConversationCsvResult {
  if (!isConversationCsvColumnMappingValid(mapping)) {
    throw new Error("Map CSV columns to user message and golden response before importing.");
  }

  const inputIndex = mapping.input!;
  const groundTruthIndex = mapping.groundTruth!;
  const outputIndex = mapping.output;
  const conversationIdIndex = mapping.conversationId;
  const turnIndexColumn = mapping.turnIndex;

  const warnings: string[] = [];
  const parsedRows: ParsedTurnRow[] = [];

  for (let rowIndex = 0; rowIndex < table.rows.length; rowIndex += 1) {
    const cells = table.rows[rowIndex];
    const input = readMappedCell(cells, inputIndex);
    const groundTruth = readMappedCell(cells, groundTruthIndex);

    if (!input || !groundTruth) {
      warnings.push(
        `Row ${rowIndex + 2}: skipped because user message or golden response is empty.`,
      );
      continue;
    }

    const conversationKey =
      conversationIdIndex !== null
        ? readMappedCell(cells, conversationIdIndex) || `row-${rowIndex + 2}`
        : `row-${rowIndex + 2}`;

    let turnOrder = rowIndex;
    if (turnIndexColumn !== null) {
      const rawTurn = readMappedCell(cells, turnIndexColumn);
      const parsedTurn = Number(rawTurn);
      if (rawTurn && Number.isFinite(parsedTurn)) {
        turnOrder = parsedTurn;
      }
    }

    const row: ParsedTurnRow = {
      conversationKey,
      turnOrder,
      input,
      groundTruth,
      rowNumber: rowIndex + 2,
    };

    if (outputIndex !== null) {
      const output = parseOutputValue(readMappedCell(cells, outputIndex));
      if (output !== undefined) row.output = output;
    }

    if (mapping.metadata.length > 0) {
      const turnMetadata: Record<string, unknown> = {};
      for (const columnIndex of mapping.metadata) {
        const header = table.headers[columnIndex] ?? "";
        const key = metadataKeyForHeader(header, columnIndex);
        const value = parseMetadataCellValue(readMappedCell(cells, columnIndex));
        if (value === undefined) continue;

        if (value && typeof value === "object" && !Array.isArray(value)) {
          Object.assign(turnMetadata, value as Record<string, unknown>);
        } else {
          turnMetadata[key] = value;
        }
      }
      if (Object.keys(turnMetadata).length > 0) {
        row.turnMetadata = turnMetadata;
      }
    }

    parsedRows.push(row);
  }

  if (parsedRows.length === 0) {
    throw new Error("No valid turn rows found after applying column mapping.");
  }

  const groups = new Map<string, ParsedTurnRow[]>();
  for (const row of parsedRows) {
    const bucket = groups.get(row.conversationKey) ?? [];
    bucket.push(row);
    groups.set(row.conversationKey, bucket);
  }

  const examples: ParsedConversationExample[] = [];

  for (const groupRows of groups.values()) {
    const sorted = [...groupRows].sort((left, right) => {
      if (left.turnOrder !== right.turnOrder) return left.turnOrder - right.turnOrder;
      return left.rowNumber - right.rowNumber;
    });

    const turns: ParsedConversationTurn[] = sorted.map((row) => {
      const turn: ParsedConversationTurn = {
        input: row.input,
        groundTruth: row.groundTruth,
      };
      if (row.output !== undefined) turn.output = row.output;
      if (row.turnMetadata) turn.metadata = row.turnMetadata;
      return turn;
    });

    examples.push({ turns });
  }

  return {
    examples,
    conversationCount: examples.length,
    turnCount: parsedRows.length,
    warnings,
  };
}

export function stampConversationDatasetVersionV1(
  datasetId: string,
  examples: ParsedConversationExample[],
): Array<{
  versionId: string;
  turns: ParsedConversationTurn[];
  metadata: Record<string, unknown>;
}> {
  const versionId = `${datasetId}:v1`;

  return examples.map((example) => ({
    versionId,
    turns: example.turns,
    metadata: {
      ...example.metadata,
      __datasetVersion: 1,
      __datasetVersionId: versionId,
      __datasetVersionLabel: "v1",
    },
  }));
}

export { columnLabel, readCsvTable, type CsvTable } from "@/lib/dataset-csv";
