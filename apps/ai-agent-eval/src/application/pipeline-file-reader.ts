import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { EvalPipelineNode } from "../domain/nocode-pipeline";

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_ROWS = 10_000;

type FileType = "csv" | "json" | "excel";
type FileFetchResponse = {
  ok: boolean;
  status: number;
  statusText: string;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
};

export type PipelineFileReaderOutput = {
  rows: Array<Record<string, unknown>>;
  columns: string[];
  rowCount: number;
  truncated: boolean;
  source: {
    type: FileType;
    location: string;
    sourceKind: "path" | "url";
    sheetName?: string;
  };
};

function stringConfig(config: Record<string, unknown>, key: string) {
  const value = config[key];
  return typeof value === "string" ? value.trim() : "";
}

function positiveIntegerConfig(
  config: Record<string, unknown>,
  key: string,
  fallback: number,
) {
  const value = config[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

function asFileType(value: string): FileType {
  if (value === "csv" || value === "json" || value === "excel") return value;
  throw new Error('File reader type must be "csv", "json", or "excel".');
}

async function loadFile(location: string) {
  if (/^https?:\/\//i.test(location)) {
    const runtime = globalThis as unknown as {
      fetch(input: string, init: { signal: unknown }): Promise<FileFetchResponse>;
      AbortSignal: { timeout(milliseconds: number): unknown };
    };
    const response = await runtime.fetch(location, {
      signal: runtime.AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(`File download failed (${response.status} ${response.statusText}).`);
    }
    const declaredLength = Number(response.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_FILE_BYTES) {
      throw new Error("File is larger than the 25 MB limit.");
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > MAX_FILE_BYTES) {
      throw new Error("File is larger than the 25 MB limit.");
    }
    return { buffer, sourceKind: "url" as const };
  }

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(location)) {
    throw new Error("Only HTTP(S) links or local file paths are supported.");
  }

  const buffer = await readFile(resolve(location));
  if (buffer.byteLength > MAX_FILE_BYTES) {
    throw new Error("File is larger than the 25 MB limit.");
  }
  return { buffer, sourceKind: "path" as const };
}

function parseCsvRows(text: string, delimiter: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (!quoted && character === delimiter) {
      row.push(value);
      value = "";
      continue;
    }
    if (!quoted && (character === "\n" || character === "\r")) {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(value);
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      value = "";
      continue;
    }
    value += character;
  }

  row.push(value);
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  if (quoted) throw new Error("CSV contains an unterminated quoted field.");
  return rows;
}

function uniqueColumnNames(values: string[]) {
  const counts = new Map<string, number>();
  return values.map((value, index) => {
    const base = value.trim() || `column_${index + 1}`;
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}

function parseCsv(
  buffer: Buffer,
  config: Record<string, unknown>,
): Array<Record<string, unknown>> {
  const delimiterValue = stringConfig(config, "delimiter") || ",";
  if (delimiterValue.length !== 1) {
    throw new Error("CSV delimiter must be exactly one character.");
  }
  const rawRows = parseCsvRows(buffer.toString("utf8").replace(/^\uFEFF/, ""), delimiterValue);
  if (rawRows.length === 0) return [];
  const hasHeader = config["hasHeader"] !== false;
  const columns = uniqueColumnNames(
    hasHeader
      ? rawRows[0]!
      : Array.from({ length: Math.max(...rawRows.map((row) => row.length)) }, (_, index) =>
          `column_${index + 1}`,
        ),
  );
  const values = hasHeader ? rawRows.slice(1) : rawRows;
  return values.map((row) =>
    Object.fromEntries(columns.map((column, index) => [column, row[index] ?? ""])),
  );
}

function normalizeJsonRows(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) {
    return value.map((item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : { value: item },
    );
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const nestedRows = Array.isArray(record["rows"])
      ? record["rows"]
      : Array.isArray(record["data"])
        ? record["data"]
        : null;
    return nestedRows ? normalizeJsonRows(nestedRows) : [record];
  }
  return [{ value }];
}

async function parseExcel(
  buffer: Buffer,
  sheetName: string,
): Promise<{ rows: Array<Record<string, unknown>>; sheetName: string }> {
  const xlsx = await import("xlsx");
  const workbook = xlsx.read(buffer, { type: "buffer" });
  const selectedSheetName = sheetName || workbook.SheetNames[0];
  if (!selectedSheetName) throw new Error("Excel workbook does not contain any sheets.");
  const sheet = workbook.Sheets[selectedSheetName];
  if (!sheet) {
    throw new Error(
      `Excel sheet "${selectedSheetName}" was not found. Available sheets: ${workbook.SheetNames.join(", ")}.`,
    );
  }
  return {
    rows: xlsx.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: null,
      raw: true,
    }),
    sheetName: selectedSheetName,
  };
}

function collectColumns(rows: Array<Record<string, unknown>>) {
  const columns: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (seen.has(key)) continue;
      seen.add(key);
      columns.push(key);
    }
  }
  return columns;
}

export async function executePipelineFileReader(
  node: EvalPipelineNode,
): Promise<PipelineFileReaderOutput> {
  const fileType = asFileType(stringConfig(node.config, "fileType") || "csv");
  const location = stringConfig(node.config, "location");
  if (!location) throw new Error("File reader requires a local path or HTTP(S) link.");

  const maxRows = positiveIntegerConfig(node.config, "maxRows", DEFAULT_MAX_ROWS);
  const loaded = await loadFile(location);
  let rows: Array<Record<string, unknown>>;
  let resolvedSheetName: string | undefined;

  if (fileType === "csv") {
    rows = parseCsv(loaded.buffer, node.config);
  } else if (fileType === "json") {
    try {
      rows = normalizeJsonRows(JSON.parse(loaded.buffer.toString("utf8")));
    } catch (error) {
      throw new Error(
        `JSON parsing failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    const parsed = await parseExcel(loaded.buffer, stringConfig(node.config, "sheetName"));
    rows = parsed.rows;
    resolvedSheetName = parsed.sheetName;
  }

  const truncated = rows.length > maxRows;
  const limitedRows = truncated ? rows.slice(0, maxRows) : rows;
  return {
    rows: limitedRows,
    columns: collectColumns(limitedRows),
    rowCount: limitedRows.length,
    truncated,
    source: {
      type: fileType,
      location,
      sourceKind: loaded.sourceKind,
      ...(resolvedSheetName ? { sheetName: resolvedSheetName } : {}),
    },
  };
}
