import { requestJsonFromLlm, resolveSyntheticLlmConfig } from "../llm-client";
import type {
  SyntheticBenchmarkCase,
  SyntheticGenerationOptions,
  SyntheticSchemaSpec,
  SyntheticTrajectoryLog,
} from "../types";
import {
  firstDateColumn,
  firstNumericColumn,
  firstTable,
  normalizeSyntheticName,
  withCasePrefix,
  schemaSummary,
  normalizeDifficulty,
} from "./common";

type LlmTrajectoryCase = {
  source_logs?: unknown;
  evolution_applied?: unknown;
  new_question?: unknown;
  expected_sql?: unknown;
  complexity?: unknown;
  complexity_change?: unknown;
  new_patterns?: unknown;
};

type LlmTrajectoryPayload = {
  generated_test_cases?: unknown;
};

function normalizeLogId(log: SyntheticTrajectoryLog, index: number): string {
  return log.id?.trim() || `trajectory_${String(index + 1).padStart(3, "0")}`;
}

function evolveSql(sql: string, schema: SyntheticSchemaSpec): string {
  const normalized = sql.trim().replace(/;+\s*$/, "");
  if (!/^\s*(select|with)\b/i.test(normalized)) {
    const table = firstTable(schema)?.name ?? "table_a";
    return `SELECT * FROM ${table} LIMIT 25`;
  }
  if (/\blimit\b/i.test(normalized)) return normalized;
  return `${normalized} LIMIT 25`;
}

function evolveQuestion(question: string, schema: SyntheticSchemaSpec): string {
  const tableName = firstTable(schema)?.name ?? "the main table";
  const numeric = firstNumericColumn(schema, firstTable(schema)?.name);
  const dateColumn = firstDateColumn(schema, firstTable(schema)?.name);
  const base = question.replace(/[?.!]\s*$/, "");

  if (dateColumn) {
    return `${base}, but focus on recent ${tableName} records by ${dateColumn}.`;
  }

  return `${base}, and return a compact sample ordered by ${numeric}.`;
}

export async function generateFromTrajectoryCases(params: {
  schema: SyntheticSchemaSpec;
  trajectoryLogs: SyntheticTrajectoryLog[];
  options: SyntheticGenerationOptions;
}): Promise<SyntheticBenchmarkCase[]> {
  const fallbackCases = (): SyntheticBenchmarkCase[] => {
    const cases: SyntheticBenchmarkCase[] = [];

    params.trajectoryLogs.forEach((log, index) => {
      const userQuestion = log.userQuestion.trim();
      if (!userQuestion) return;
      const sourceId = normalizeLogId(log, index);
      const sql = log.agentSql?.trim() || "";

      cases.push({
        id: "",
        difficulty: /\bjoin|group by|with|over\s*\(/i.test(sql)
          ? "hard"
          : "medium",
        expectedBehavior: /^\s*(select|with)\b/i.test(sql)
          ? "answer"
          : "answer",
        input: evolveQuestion(userQuestion, params.schema),
        goldenSql: evolveSql(sql, params.schema),
        goldenInsight: "",
        source: {
          method: "from_trajectory",
          sourceIds: [sourceId],
          strategies: ["evolve_question", "add_limit"],
          complexityDelta: 1,
        },
      });
    });

    for (let index = 0; index < params.trajectoryLogs.length - 1; index += 2) {
      const left = params.trajectoryLogs[index];
      const right = params.trajectoryLogs[index + 1];
      if (!left || !right) continue;
      if (!left.userQuestion.trim() || !right.userQuestion.trim()) continue;
      const leftId = normalizeLogId(left, index);
      const rightId = normalizeLogId(right, index + 1);
      const table = firstTable(params.schema)?.name ?? "table_a";
      const numeric = firstNumericColumn(params.schema, table);

      cases.push({
        id: "",
        difficulty: "hard",
        expectedBehavior: "answer",
        input:
          `Combine these historical intents: ${left.userQuestion.trim()} ` +
          `Also account for: ${right.userQuestion.trim()}`,
        goldenSql:
          left.agentSql && /^\s*(select|with)\b/i.test(left.agentSql)
            ? evolveSql(left.agentSql, params.schema)
            : `SELECT ${numeric}, COUNT(*) AS total_count FROM ${table} GROUP BY ${numeric} ORDER BY total_count DESC LIMIT 10`,
        goldenInsight: "",
        source: {
          method: "from_trajectory",
          sourceIds: [leftId, rightId],
          strategies: ["combine_questions"],
          complexityDelta: 2,
        },
      });
    }

    return cases;
  };

  const config = resolveSyntheticLlmConfig(params.options.llm);
  const payload = await requestJsonFromLlm<LlmTrajectoryPayload>({
    config,
    systemPrompt:
      "You generate NL-to-SQL eval cases by learning from production agent trajectories. Return strict JSON only.",
    userPrompt:
      `Schema:\n${schemaSummary(params.schema)}\n\n` +
      `Production trajectory logs:\n${JSON.stringify(params.trajectoryLogs, null, 2)}\n\n` +
      "Generate evolved test cases that are meaningfully different from the source logs.\n" +
      "Process to follow:\n" +
      "1. Extract patterns: question type, tables, filters, time ranges, joins, aggregations.\n" +
      "2. Evolve: combine logs, mutate thresholds/timeframes, add constraints, add aggregation or grouping.\n" +
      "3. Validate mentally: question must be coherent and SQL must use only schema tables/columns.\n" +
      'Return JSON {"generated_test_cases":[...]} where each case has source_logs, evolution_applied, new_question, expected_sql, complexity, complexity_change, new_patterns.\n' +
      "SQL must be DuckDB-compatible read-only SELECT/WITH SQL. For month grouping use strftime(CAST(date_column AS DATE), '%Y-%m'), not SQLite argument order.",
    fallback: () => ({
      generated_test_cases: fallbackCases().map((caseItem) => ({
        source_logs: caseItem.source?.sourceIds ?? [],
        evolution_applied:
          caseItem.source?.strategies?.join(", ") ?? "fallback",
        new_question: caseItem.input,
        expected_sql: caseItem.goldenSql,
        complexity: caseItem.difficulty,
        complexity_change: caseItem.source?.complexityDelta
          ? `+${caseItem.source.complexityDelta}`
          : "+1",
        new_patterns: caseItem.source?.strategies ?? [],
      })),
    }),
  });

  const rawCases = Array.isArray(payload.generated_test_cases)
    ? payload.generated_test_cases
    : [];
  const cases = rawCases
    .filter(
      (entry): entry is LlmTrajectoryCase =>
        Boolean(entry) && typeof entry === "object",
    )
    .map((entry): SyntheticBenchmarkCase | null => {
      const input =
        typeof entry.new_question === "string" ? entry.new_question.trim() : "";
      const goldenSql =
        typeof entry.expected_sql === "string" ? entry.expected_sql.trim() : "";
      if (!input || !goldenSql) return null;
      const sourceIds = Array.isArray(entry.source_logs)
        ? entry.source_logs.filter(
            (item): item is string => typeof item === "string",
          )
        : [];
      const strategies =
        typeof entry.evolution_applied === "string"
          ? [entry.evolution_applied]
          : [];
      const newPatterns = Array.isArray(entry.new_patterns)
        ? entry.new_patterns.filter(
            (item): item is string => typeof item === "string",
          )
        : [];
      return {
        id: "",
        difficulty: normalizeDifficulty(entry.complexity),
        expectedBehavior: "answer",
        input,
        goldenSql,
        goldenInsight: "",
        source: {
          method: "from_trajectory",
          sourceIds,
          strategies: [...strategies, ...newPatterns],
          complexityDelta:
            typeof entry.complexity_change === "string" &&
            entry.complexity_change.includes("+")
              ? Number.parseInt(entry.complexity_change.replace(/\D+/g, ""), 10)
              : undefined,
        },
      };
    })
    .filter((entry): entry is SyntheticBenchmarkCase => entry !== null);

  return withCasePrefix(
    (cases.length > 0 ? cases : fallbackCases()).map((caseItem) => ({
      ...caseItem,
      id: normalizeSyntheticName(caseItem.id),
    })),
    "from_trajectory",
  );
}
