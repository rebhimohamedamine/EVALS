export const DATASET_CSV_FIELDS = [
  { key: "input", label: "Input", required: true, multiple: false },
  { key: "output", label: "Output", required: false, multiple: false },
  { key: "goldenOutput", label: "Expected output", required: true, multiple: false },
  { key: "context", label: "Context", required: false, multiple: false },
  { key: "metadata", label: "Metadata", required: false, multiple: true },
] as const;

export type DatasetCsvFieldKey = (typeof DATASET_CSV_FIELDS)[number]["key"];

export type DatasetCsvColumnMapping = {
  input: number | null;
  output: number | null;
  goldenOutput: number | null;
  context: number | null;
  metadata: number[];
};

export type CsvTable = {
  headers: string[];
  rows: string[][];
};

export type ParsedDatasetCsvRow = {
  input: string;
  goldenOutput: string;
  context?: string;
  output?: unknown;
  metadata?: Record<string, unknown>;
};

export type ParseDatasetCsvResult = {
  rows: ParsedDatasetCsvRow[];
  warnings: string[];
};

const SINGLE_FIELD_KEYS: Exclude<DatasetCsvFieldKey, "metadata">[] = [
  "input",
  "output",
  "goldenOutput",
  "context",
];

export function createEmptyCsvColumnMapping(): DatasetCsvColumnMapping {
  return {
    input: null,
    output: null,
    goldenOutput: null,
    context: null,
    metadata: [],
  };
}

function normalizeHeader(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, "_");
}

export function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];

    if (char === "\"") {
      if (inQuotes && next === "\"") {
        current += "\"";
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      cells.push(current);
      current = "";
      continue;
    }

    current += char;
  }

  cells.push(current);
  return cells.map((cell) => cell.trim());
}

export function readCsvTable(text: string): CsvTable {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!normalized) {
    throw new Error("CSV file is empty.");
  }

  const lines = normalized.split("\n").filter((line) => line.trim().length > 0);
  if (lines.length < 2) {
    throw new Error("CSV must include a header row and at least one data row.");
  }

  const headers = parseCsvLine(lines[0]);
  if (headers.length === 0 || headers.every((header) => header.length === 0)) {
    throw new Error("CSV header row is empty.");
  }

  const dataLines = lines.slice(1);

  const rows = dataLines.map((line) => {
    const cells = parseCsvLine(line);
    return headers.map((_, columnIndex) => cells[columnIndex]?.trim() ?? "");
  });

  return { headers, rows };
}

export function suggestCsvColumnMapping(headers: string[]): DatasetCsvColumnMapping {
  const mapping = createEmptyCsvColumnMapping();
  const normalized = headers.map((header) => normalizeHeader(header));

  for (let index = 0; index < normalized.length; index += 1) {
    const header = normalized[index];
    if (header === "input" && mapping.input === null) mapping.input = index;
    if (header === "output" && mapping.output === null) mapping.output = index;
    if (header === "goldenoutput" && mapping.goldenOutput === null) {
      mapping.goldenOutput = index;
    }
    if (header === "context" && mapping.context === null) mapping.context = index;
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

export function isCsvColumnMappingValid(mapping: DatasetCsvColumnMapping): boolean {
  return mapping.input !== null && mapping.goldenOutput !== null;
}

export function mapCsvTableToDatasetRows(
  table: CsvTable,
  mapping: DatasetCsvColumnMapping,
): ParseDatasetCsvResult {
  if (!isCsvColumnMappingValid(mapping)) {
    throw new Error("Map CSV columns to input and expected output before importing.");
  }

  const inputIndex = mapping.input!;
  const goldenIndex = mapping.goldenOutput!;
  const outputIndex = mapping.output;
  const contextIndex = mapping.context;

  const warnings: string[] = [];
  const rows: ParsedDatasetCsvRow[] = [];

  for (let rowIndex = 0; rowIndex < table.rows.length; rowIndex += 1) {
    const cells = table.rows[rowIndex];
    const input = readMappedCell(cells, inputIndex);
    const goldenOutput = readMappedCell(cells, goldenIndex);

    if (!input || !goldenOutput) {
      warnings.push(`Row ${rowIndex + 2}: skipped because input or expected output is empty.`);
      continue;
    }

    const row: ParsedDatasetCsvRow = {
      input,
      goldenOutput,
    };

    if (contextIndex !== null) {
      const context = readMappedCell(cells, contextIndex);
      if (context) row.context = context;
    }

    if (outputIndex !== null) {
      const output = parseOutputValue(readMappedCell(cells, outputIndex));
      if (output !== undefined) row.output = output;
    }

    if (mapping.metadata.length > 0) {
      const metadata: Record<string, unknown> = {};
      for (const columnIndex of mapping.metadata) {
        const header = table.headers[columnIndex] ?? "";
        const key = metadataKeyForHeader(header, columnIndex);
        const value = parseMetadataCellValue(readMappedCell(cells, columnIndex));
        if (value === undefined) continue;

        if (value && typeof value === "object" && !Array.isArray(value)) {
          Object.assign(metadata, value as Record<string, unknown>);
        } else {
          metadata[key] = value;
        }
      }
      if (Object.keys(metadata).length > 0) {
        row.metadata = metadata;
      }
    }

    rows.push(row);
  }

  if (rows.length === 0) {
    throw new Error("No valid rows found after applying column mapping.");
  }

  return { rows, warnings };
}

export function stampDatasetVersionV1(
  datasetId: string,
  rows: ParsedDatasetCsvRow[],
): Array<{
  input: string;
  goldenOutput: string;
  context?: string;
  output?: unknown;
  versionId: string;
  metadata: Record<string, unknown>;
}> {
  const versionId = `${datasetId}:v1`;

  return rows.map((row) => ({
    input: row.input,
    goldenOutput: row.goldenOutput,
    context: row.context,
    output: row.output,
    versionId,
    metadata: {
      ...row.metadata,
      __datasetVersion: 1,
      __datasetVersionId: versionId,
      __datasetVersionLabel: "v1",
    },
  }));
}

export function getLinkedColumnIndices(mapping: DatasetCsvColumnMapping): number[] {
  const linked = new Set<number>();
  for (const field of SINGLE_FIELD_KEYS) {
    const index = mapping[field];
    if (index !== null) linked.add(index);
  }
  for (const index of mapping.metadata) {
    linked.add(index);
  }
  return Array.from(linked);
}

export function columnLabel(headers: string[], columnIndex: number) {
  return headers[columnIndex]?.trim() || `Column ${columnIndex + 1}`;
}
