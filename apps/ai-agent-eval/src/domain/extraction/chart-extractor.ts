import { BaseExtractor } from "./extractor-base";

type JsonLikeOutput = {
  chartSpec?: unknown;
  connectorResponse?: {
    results?: Array<{
      trace?: { steps?: unknown };
    }>;
  };
};

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function findChartConfig(value: unknown): Record<string, unknown> | null {
  const parsed = parseJson(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record["chartType"] === "string" && Array.isArray(record["data"])) {
    return record;
  }
  return findChartConfig(record["output"]);
}

export class ChartExtractor extends BaseExtractor {
  readonly id = "chart";

  extract(output: string) {
    const parsed = parseJson(output) as JsonLikeOutput | null;
    const direct = findChartConfig(parsed?.chartSpec);
    if (direct) return { chartSpec: JSON.stringify(direct) };

    const steps =
      parsed?.connectorResponse?.results?.flatMap(
        (result) => result.trace?.steps ?? [],
      ) ?? [];

    for (let index = steps.length - 1; index >= 0; index -= 1) {
      const step = steps[index];
      if (!step || typeof step !== "object") continue;
      const record = step as Record<string, unknown>;
      const name = String(record["name"] ?? "");
      if (
        record["type"] !== "tool_call" ||
        !["generateChart", "chartSubagent"].includes(name)
      ) {
        continue;
      }
      const chart = findChartConfig(record["output"]);
      if (chart) return { chartSpec: JSON.stringify(chart) };
    }

    return {};
  }
}
