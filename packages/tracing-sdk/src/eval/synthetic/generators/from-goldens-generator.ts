import { requestJsonFromLlm, resolveSyntheticLlmConfig } from "../llm-client";
import type {
  SyntheticBenchmarkCase,
  SyntheticGenerationOptions,
  SyntheticGoldenInput,
  SyntheticSchemaSpec,
} from "../types";
import {
  normalizeDifficulty,
  normalizeExpectedBehavior,
  schemaSummary,
  withCasePrefix,
} from "./common";

type LlmGoldenCase = {
  source_goldens?: unknown;
  evolution_strategies?: unknown;
  original?: unknown;
  evolved?: unknown;
  expected_sql?: unknown;
  expected_behavior?: unknown;
  complexity?: unknown;
  complexity_delta?: unknown;
  test_type?: unknown;
};

type LlmGoldensPayload = {
  evolved_goldens?: unknown;
};

function mutateNumbers(value: string): string {
  return value.replace(/\b(\d+)(?:\.\d+)?\b/g, (match) => {
    const numberValue = Number.parseFloat(match);
    if (!Number.isFinite(numberValue)) return match;
    const nextValue =
      numberValue >= 100 ? Math.round(numberValue * 1.5) : numberValue + 5;
    return String(nextValue);
  });
}

function rephraseQuestion(value: string): string {
  return value
    .replace(/^show me\b/i, "List")
    .replace(/^how many\b/i, "Count how many")
    .replace(/^what is\b/i, "Calculate")
    .replace(/^find\b/i, "Identify");
}

function ensureLimit(sql: string): string {
  if (/\blimit\b/i.test(sql) || !/^\s*(select|with)\b/i.test(sql)) return sql;
  return `${sql.replace(/;+\s*$/, "")} LIMIT 25`;
}

function toCase(golden: SyntheticGoldenInput): SyntheticBenchmarkCase | null {
  const input = golden.input.trim();
  const goldenSql = golden.goldenSql?.trim() ?? "";
  if (!input || !goldenSql) return null;

  return {
    id: "",
    difficulty: normalizeDifficulty(golden.difficulty),
    expectedBehavior: normalizeExpectedBehavior(golden.expectedBehavior),
    input,
    goldenSql,
    goldenInsight: golden.goldenInsight?.trim() ?? "",
    source: {
      method: "from_goldens",
      sourceIds: [golden.id],
    },
  };
}

export async function generateFromGoldensCases(params: {
  schema: SyntheticSchemaSpec;
  goldens: SyntheticGoldenInput[];
  options: SyntheticGenerationOptions;
}): Promise<SyntheticBenchmarkCase[]> {
  const fallbackCases = (): SyntheticBenchmarkCase[] => {
    const cases: SyntheticBenchmarkCase[] = [];

    for (const golden of params.goldens) {
      const base = toCase(golden);
      if (!base) continue;

      cases.push({
        ...base,
        input: rephraseQuestion(base.input),
        source: {
          method: "from_goldens",
          sourceIds: [golden.id],
          strategies: ["rephrase"],
        },
      });

      cases.push({
        ...base,
        input: `${base.input.replace(/[?.!]\s*$/, "")}, returning only a compact sample.`,
        goldenSql: ensureLimit(base.goldenSql),
        source: {
          method: "from_goldens",
          sourceIds: [golden.id],
          strategies: ["add_constraint"],
        },
      });

      const mutatedInput = mutateNumbers(base.input);
      const mutatedSql = mutateNumbers(base.goldenSql);
      if (mutatedInput !== base.input || mutatedSql !== base.goldenSql) {
        cases.push({
          ...base,
          input: mutatedInput,
          goldenSql: mutatedSql,
          source: {
            method: "from_goldens",
            sourceIds: [golden.id],
            strategies: ["mutate_value"],
          },
        });
      }
    }

    for (let index = 0; index < params.goldens.length - 1; index += 2) {
      const leftGolden = params.goldens[index];
      const rightGolden = params.goldens[index + 1];
      if (!leftGolden || !rightGolden) continue;

      const left = toCase(leftGolden);
      const right = toCase(rightGolden);
      if (!left || !right) continue;
      cases.push({
        ...left,
        difficulty: "hard",
        input: `Answer both: ${left.input.replace(/[?.!]\s*$/, "")}; then ${right.input}`,
        goldenSql: left.goldenSql,
        goldenInsight:
          left.goldenInsight ||
          "The assistant should answer the first analytical request safely and acknowledge the second requested comparison if needed.",
        source: {
          method: "from_goldens",
          sourceIds: [leftGolden.id, rightGolden.id],
          strategies: ["combine_questions"],
          complexityDelta: 1,
        },
      });
    }

    return cases;
  };

  const config = resolveSyntheticLlmConfig(params.options.llm);
  const payload = await requestJsonFromLlm<LlmGoldensPayload>({
    config,
    systemPrompt:
      "You generate NL-to-SQL eval cases by evolving existing golden tests. Return strict JSON only.",
    userPrompt:
      `Schema:\n${schemaSummary(params.schema)}\n\n` +
      `Existing goldens:\n${JSON.stringify(params.goldens, null, 2)}\n\n` +
      "Generate evolved golden tests using mutations and combinations.\n" +
      "Use these strategies where appropriate: mutate_value, add_constraint, combine_questions, rephrase, increase_complexity, add_edge_case.\n" +
      "Rules:\n" +
      "- Preserve correctness unless the test is deliberately ambiguity/refusal handling.\n" +
      "- Make each evolved question meaningfully different from the source golden.\n" +
      "- SQL must be DuckDB-compatible read-only SELECT/WITH SQL and only use schema tables/columns.\n" +
      "- For month grouping use strftime(CAST(date_column AS DATE), '%Y-%m'), not SQLite argument order.\n" +
      "- If a case should not execute SQL, set expected_behavior to a clarification/refusal sentence and omit expected_sql.\n" +
      'Return JSON {"evolved_goldens":[...]} where each case has source_goldens, evolution_strategies, original, evolved, expected_sql, expected_behavior, complexity, complexity_delta, test_type.',
    fallback: () => ({
      evolved_goldens: fallbackCases().map((caseItem) => ({
        source_goldens: caseItem.source?.sourceIds ?? [],
        evolution_strategies: caseItem.source?.strategies ?? [],
        original: "",
        evolved: caseItem.input,
        expected_sql: caseItem.goldenSql,
        expected_behavior: caseItem.goldenInsight,
        complexity: caseItem.difficulty,
        complexity_delta: caseItem.source?.complexityDelta ?? 0,
        test_type: caseItem.expectedBehavior,
      })),
    }),
  });

  const rawCases = Array.isArray(payload.evolved_goldens)
    ? payload.evolved_goldens
    : [];
  const cases = rawCases
    .filter(
      (entry): entry is LlmGoldenCase =>
        Boolean(entry) && typeof entry === "object",
    )
    .map((entry): SyntheticBenchmarkCase | null => {
      const input =
        typeof entry.evolved === "string" ? entry.evolved.trim() : "";
      const goldenSql =
        typeof entry.expected_sql === "string" ? entry.expected_sql.trim() : "";
      const goldenInsight =
        typeof entry.expected_behavior === "string"
          ? entry.expected_behavior.trim()
          : "";
      if (!input || (!goldenSql && !goldenInsight)) return null;
      const sourceIds = Array.isArray(entry.source_goldens)
        ? entry.source_goldens.filter(
            (item): item is string => typeof item === "string",
          )
        : [];
      const strategies = Array.isArray(entry.evolution_strategies)
        ? entry.evolution_strategies.filter(
            (item): item is string => typeof item === "string",
          )
        : [];
      const complexityDelta =
        typeof entry.complexity_delta === "number"
          ? entry.complexity_delta
          : typeof entry.complexity_delta === "string"
            ? Number.parseInt(
                entry.complexity_delta.replace(/[^\d-]+/g, ""),
                10,
              )
            : undefined;

      return {
        id: "",
        difficulty: normalizeDifficulty(entry.complexity),
        expectedBehavior: goldenSql ? "answer" : "refuse",
        input,
        goldenSql,
        goldenInsight,
        source: {
          method: "from_goldens",
          sourceIds,
          strategies,
          complexityDelta: Number.isFinite(complexityDelta)
            ? complexityDelta
            : undefined,
        },
      };
    })
    .filter((entry): entry is SyntheticBenchmarkCase => entry !== null);

  return withCasePrefix(
    cases.length > 0 ? cases : fallbackCases(),
    "from_goldens",
  );
}
