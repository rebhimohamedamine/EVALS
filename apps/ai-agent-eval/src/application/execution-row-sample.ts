import type { MetricDetailValue } from "../domain/evaluation";

export type ExecutionRowSample = {
  goldenRows: ReadonlyArray<Record<string, MetricDetailValue>>;
  predictedRows: ReadonlyArray<Record<string, MetricDetailValue>>;
  goldenRowCount: number;
  predictedRowCount: number;
  truncated: boolean;
  recomputed?: boolean;
};

export const EXECUTION_ROW_SAMPLE_CAP = 20;

function toJsonSafeCell(value: unknown): MetricDetailValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");
  if (Array.isArray(value)) return value.map(toJsonSafeCell);
  if (typeof value === "object") {
    const safe: Record<string, MetricDetailValue> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      safe[key] = toJsonSafeCell(entry);
    }
    return safe;
  }
  return String(value);
}

function toJsonSafeRow(row: Record<string, unknown>): Record<string, MetricDetailValue> {
  const safe: Record<string, MetricDetailValue> = {};
  for (const [key, value] of Object.entries(row)) {
    safe[key] = toJsonSafeCell(value);
  }
  return safe;
}

function capRows(
  rows: Array<Record<string, unknown>>,
): { rows: Array<Record<string, MetricDetailValue>>; truncated: boolean } {
  return {
    rows: rows.slice(0, EXECUTION_ROW_SAMPLE_CAP).map(toJsonSafeRow),
    truncated: rows.length > EXECUTION_ROW_SAMPLE_CAP,
  };
}

export function sampleExecutionRows(params: {
  goldenRows: Array<Record<string, unknown>>;
  predictedRows: Array<Record<string, unknown>>;
  recomputed?: boolean;
}): ExecutionRowSample {
  const golden = capRows(params.goldenRows);
  const predicted = capRows(params.predictedRows);
  return {
    goldenRows: golden.rows,
    predictedRows: predicted.rows,
    goldenRowCount: params.goldenRows.length,
    predictedRowCount: params.predictedRows.length,
    truncated: golden.truncated || predicted.truncated,
    ...(params.recomputed ? { recomputed: true } : {}),
  };
}
