import { requestJsonFromLlm, resolveSyntheticLlmConfig } from "../llm-client";
import type {
  SyntheticBenchmarkCase,
  SyntheticGenerationOptions,
  SyntheticSchemaSpec,
  SyntheticSqlCapability,
} from "../types";
import {
  findJoinPair,
  firstNumericColumn,
  firstTable,
  firstTextColumn,
  normalizeDifficulty,
  normalizeExpectedBehavior,
  schemaSummary,
  withCasePrefix,
} from "./common";

type LlmToolCase = {
  patternName?: unknown;
  difficulty?: unknown;
  expectedBehavior?: unknown;
  question?: unknown;
  goldenSql?: unknown;
};

type LlmToolPayload = {
  cases?: unknown;
};

function fallbackCaseForCapability(
  schema: SyntheticSchemaSpec,
  capability: SyntheticSqlCapability,
): SyntheticBenchmarkCase {
  const table = firstTable(schema);
  const tableName = table?.name ?? "table_a";
  const numeric = firstNumericColumn(schema, tableName);
  const text = firstTextColumn(schema, tableName);
  const join = findJoinPair(schema);
  const pattern = capability.patternName.toLowerCase();

  if (pattern.includes("join") && join) {
    return {
      id: "",
      difficulty: capability.complexity >= 3 ? "hard" : "medium",
      expectedBehavior: "answer",
      input: `Show ${join.leftTable} records with matching ${join.rightTable} details.`,
      goldenSql: `SELECT l.*, r.* FROM ${join.leftTable} l JOIN ${join.rightTable} r ON l.${join.leftColumn} = r.${join.rightColumn} LIMIT 25`,
      goldenInsight: "",
      source: {
        method: "from_tools",
        requiredPattern: capability.patternName,
      },
    };
  }

  if (pattern.includes("window") || pattern.includes("rank")) {
    return {
      id: "",
      difficulty: "hard",
      expectedBehavior: "answer",
      input: `Rank ${tableName} rows by ${numeric}.`,
      goldenSql: `SELECT *, RANK() OVER (ORDER BY ${numeric} DESC) AS rank_value FROM ${tableName} LIMIT 25`,
      goldenInsight: "",
      source: {
        method: "from_tools",
        requiredPattern: capability.patternName,
      },
    };
  }

  if (pattern.includes("subquery")) {
    return {
      id: "",
      difficulty: "hard",
      expectedBehavior: "answer",
      input: `Find ${tableName} rows where ${numeric} is above the table average.`,
      goldenSql: `SELECT * FROM ${tableName} WHERE ${numeric} > (SELECT AVG(${numeric}) FROM ${tableName}) LIMIT 25`,
      goldenInsight: "",
      source: {
        method: "from_tools",
        requiredPattern: capability.patternName,
      },
    };
  }

  if (pattern.includes("group") || pattern.includes("aggregation")) {
    return {
      id: "",
      difficulty: "medium",
      expectedBehavior: "answer",
      input: `Count ${tableName} rows grouped by ${text}.`,
      goldenSql: `SELECT ${text}, COUNT(*) AS total_count FROM ${tableName} GROUP BY ${text} ORDER BY total_count DESC LIMIT 10`,
      goldenInsight: "",
      source: {
        method: "from_tools",
        requiredPattern: capability.patternName,
      },
    };
  }

  return {
    id: "",
    difficulty: capability.complexity >= 3 ? "medium" : "easy",
    expectedBehavior: "answer",
    input: `List sample ${tableName} records ordered by ${numeric}.`,
    goldenSql: `SELECT * FROM ${tableName} ORDER BY ${numeric} DESC LIMIT 10`,
    goldenInsight: "",
    source: {
      method: "from_tools",
      requiredPattern: capability.patternName,
    },
  };
}

function parseToolCases(payload: LlmToolPayload): SyntheticBenchmarkCase[] {
  const rawCases = Array.isArray(payload.cases) ? payload.cases : [];
  const cases: SyntheticBenchmarkCase[] = [];

  for (const raw of rawCases) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as LlmToolCase;
    const question =
      typeof row.question === "string" ? row.question.trim() : "";
    const goldenSql =
      typeof row.goldenSql === "string" ? row.goldenSql.trim() : "";
    const patternName =
      typeof row.patternName === "string" ? row.patternName.trim() : "";
    if (!question || !goldenSql || !patternName) continue;

    cases.push({
      id: "",
      difficulty: normalizeDifficulty(row.difficulty),
      expectedBehavior: normalizeExpectedBehavior(row.expectedBehavior),
      input: question,
      goldenSql,
      goldenInsight: "",
      source: {
        method: "from_tools",
        requiredPattern: patternName,
      },
    });
  }

  return cases;
}

export async function generateFromToolsCases(params: {
  schema: SyntheticSchemaSpec;
  capabilities: SyntheticSqlCapability[];
  options: SyntheticGenerationOptions;
}): Promise<SyntheticBenchmarkCase[]> {
  const capabilities = params.capabilities.filter(
    (capability) => capability.patternName.trim().length > 0,
  );
  if (capabilities.length === 0) return [];

  const config = resolveSyntheticLlmConfig(params.options.llm);
  const payload = await requestJsonFromLlm<LlmToolPayload>({
    config,
    systemPrompt:
      "You create NL-to-SQL eval cases that each require a named SQL capability. Return strict JSON only.",
    userPrompt:
      `Domain: ${params.schema.domain}\n` +
      `Schema:\n${schemaSummary(params.schema)}\n\n` +
      `Capabilities:\n${JSON.stringify(capabilities, null, 2)}\n\n` +
      'Return JSON object {"cases":[...]} with one or more cases per capability.\n' +
      "Each case must contain patternName, difficulty, expectedBehavior, question, goldenSql.\n" +
      "Use DuckDB-compatible read-only SQL. Do not invent tables or columns. For month grouping use strftime(CAST(date_column AS DATE), '%Y-%m').",
    fallback: () => ({
      cases: capabilities.map((capability) => {
        const item = fallbackCaseForCapability(params.schema, capability);
        return {
          patternName: capability.patternName,
          difficulty: item.difficulty,
          expectedBehavior: item.expectedBehavior,
          question: item.input,
          goldenSql: item.goldenSql,
        };
      }),
    }),
  });

  const parsed = parseToolCases(payload);
  const fallback = capabilities.map((capability) =>
    fallbackCaseForCapability(params.schema, capability),
  );
  return withCasePrefix(parsed.length > 0 ? parsed : fallback, "from_tools");
}
