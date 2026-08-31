import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { getSyntheticTargetCounts } from "./case-generator";
import { attachGoldenInsights } from "./insight-generator";
import { generateFromGoldensCases } from "./generators/from-goldens-generator";
import { generateFromScratchCases } from "./generators/from-scratch-generator";
import { generateFromToolsCases } from "./generators/from-tools-generator";
import { generateFromTrajectoryCases } from "./generators/from-trajectory-generator";
import { buildSyntheticSchemaAndSqlite } from "./schema-builder";
import { validateSyntheticCases } from "./sql-validator";
import type {
  SyntheticBenchmarkDataset,
  SyntheticBenchmarkCase,
  SyntheticDifficulty,
  SyntheticExpectedBehavior,
  SyntheticGenerationOptions,
  SyntheticGenerationMethod,
  SyntheticGoldenInput,
  SyntheticSchemaSpec,
  SyntheticSqlCapability,
  SyntheticTrajectoryLog,
} from "./types";

function normalizeDomain(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  return normalized.length > 0 ? normalized : "synthetic_domain";
}

function withDefaults(
  options: SyntheticGenerationOptions,
): SyntheticGenerationOptions {
  const domain = normalizeDomain(options.domain);
  const outputRoot = resolve(options.outputRoot);

  return {
    ...options,
    domain,
    outputRoot,
    method: options.method ?? "from_scratch",
    seed: options.seed ?? 42,
  };
}

export type SyntheticPipelineOutput = {
  dataset: SyntheticBenchmarkDataset;
  datasetPath: string;
  sqlitePath: string;
  casesPath: string;
};

function readJsonFile(path: string): unknown {
  return JSON.parse(readFileSync(resolve(path), "utf8")) as unknown;
}

function loadSchema(path?: string): SyntheticSchemaSpec | undefined {
  if (!path || !existsSync(resolve(path))) return undefined;
  const parsed = readJsonFile(path);
  if (!parsed || typeof parsed !== "object") return undefined;
  const candidate = parsed as Partial<SyntheticSchemaSpec>;
  if (
    !Array.isArray(candidate.tables) ||
    typeof candidate.domain !== "string"
  ) {
    return undefined;
  }
  return candidate as SyntheticSchemaSpec;
}

function loadCapabilities(path?: string): SyntheticSqlCapability[] {
  if (!path || !existsSync(resolve(path))) return [];
  const parsed = readJsonFile(path);
  const raw = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { sql_capabilities?: unknown }).sql_capabilities)
      ? (parsed as { sql_capabilities: unknown[] }).sql_capabilities
      : Array.isArray((parsed as { capabilities?: unknown }).capabilities)
        ? (parsed as { capabilities: unknown[] }).capabilities
        : [];

  return raw
    .filter(
      (entry): entry is Record<string, unknown> =>
        Boolean(entry) && typeof entry === "object",
    )
    .map((entry) => ({
      patternName:
        typeof entry["patternName"] === "string"
          ? entry["patternName"]
          : typeof entry["pattern_name"] === "string"
            ? entry["pattern_name"]
            : "",
      complexity:
        typeof entry["complexity"] === "number"
          ? entry["complexity"]
          : Number.parseInt(String(entry["complexity"] ?? "1"), 10),
      examples: Array.isArray(entry["examples"])
        ? entry["examples"].filter(
            (item): item is string => typeof item === "string",
          )
        : undefined,
      requiredFeatures: Array.isArray(entry["requiredFeatures"])
        ? entry["requiredFeatures"].filter(
            (item): item is string => typeof item === "string",
          )
        : undefined,
    }))
    .filter((entry) => entry.patternName.trim().length > 0);
}

function loadTrajectoryLogs(path?: string): SyntheticTrajectoryLog[] {
  if (!path || !existsSync(resolve(path))) return [];
  const parsed = readJsonFile(path);
  const raw = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { content?: unknown }).content)
      ? (parsed as { content: unknown[] }).content
      : Array.isArray((parsed as { trajectory_logs?: unknown }).trajectory_logs)
        ? (parsed as { trajectory_logs: unknown[] }).trajectory_logs
        : [];

  return raw
    .filter(
      (entry): entry is Record<string, unknown> =>
        Boolean(entry) && typeof entry === "object",
    )
    .map((entry, index) => ({
      id: typeof entry["id"] === "string" ? entry["id"] : `log_${index + 1}`,
      timestamp:
        typeof entry["timestamp"] === "string" ? entry["timestamp"] : undefined,
      database:
        typeof entry["database"] === "string" ? entry["database"] : undefined,
      userQuestion:
        typeof entry["userQuestion"] === "string"
          ? entry["userQuestion"]
          : typeof entry["user_question"] === "string"
            ? entry["user_question"]
            : "",
      agentSql:
        typeof entry["agentSql"] === "string"
          ? entry["agentSql"]
          : typeof entry["agent_sql"] === "string"
            ? entry["agent_sql"]
            : undefined,
      agentAnswer:
        typeof entry["agentAnswer"] === "string"
          ? entry["agentAnswer"]
          : typeof entry["agent_answer"] === "string"
            ? entry["agent_answer"]
            : undefined,
    }))
    .filter((entry) => entry.userQuestion.trim().length > 0);
}

function loadGoldens(path?: string): SyntheticGoldenInput[] {
  if (!path || !existsSync(resolve(path))) return [];
  const parsed = readJsonFile(path);
  const raw = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { goldens?: unknown }).goldens)
      ? (parsed as { goldens: unknown[] }).goldens
      : Array.isArray(
            (parsed as { existing_goldens?: unknown }).existing_goldens,
          )
        ? (parsed as { existing_goldens: unknown[] }).existing_goldens
        : Array.isArray((parsed as { cases?: unknown }).cases)
          ? (parsed as { cases: unknown[] }).cases
          : [];

  return raw
    .filter(
      (entry): entry is Record<string, unknown> =>
        Boolean(entry) && typeof entry === "object",
    )
    .map((entry, index) => ({
      id: typeof entry["id"] === "string" ? entry["id"] : `golden_${index + 1}`,
      input:
        typeof entry["input"] === "string"
          ? entry["input"]
          : typeof entry["question"] === "string"
            ? entry["question"]
            : "",
      goldenSql:
        typeof entry["goldenSql"] === "string"
          ? entry["goldenSql"]
          : typeof entry["expected_sql"] === "string"
            ? entry["expected_sql"]
            : undefined,
      goldenInsight:
        typeof entry["goldenInsight"] === "string"
          ? entry["goldenInsight"]
          : typeof entry["expected_behavior"] === "string"
            ? entry["expected_behavior"]
            : undefined,
      difficulty:
        typeof entry["difficulty"] === "string"
          ? (entry["difficulty"] as SyntheticDifficulty)
          : undefined,
      expectedBehavior:
        typeof entry["expectedBehavior"] === "string"
          ? ((entry["expectedBehavior"] === "refuse"
              ? "refuse"
              : "answer") as SyntheticExpectedBehavior)
          : undefined,
    }))
    .filter((entry) => entry.input.trim().length > 0);
}

function toGoldens(cases: SyntheticBenchmarkCase[]): SyntheticGoldenInput[] {
  return cases.map((caseItem) => ({
    id: caseItem.id,
    input: caseItem.input,
    goldenSql: caseItem.goldenSql,
    goldenInsight: caseItem.goldenInsight,
    difficulty: caseItem.difficulty,
    expectedBehavior: caseItem.expectedBehavior,
  }));
}

function dedupeCases(
  cases: SyntheticBenchmarkCase[],
): SyntheticBenchmarkCase[] {
  const seen = new Set<string>();
  const deduped: SyntheticBenchmarkCase[] = [];

  for (const caseItem of cases) {
    const key = `${caseItem.input.trim().toLowerCase()}::${caseItem.goldenSql.trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(caseItem);
  }

  return deduped;
}

async function generateCasesForMethod(params: {
  method: SyntheticGenerationMethod;
  schema: SyntheticSchemaSpec;
  options: SyntheticGenerationOptions;
  capabilities: SyntheticSqlCapability[];
  trajectoryLogs: SyntheticTrajectoryLog[];
  goldens: SyntheticGoldenInput[];
}): Promise<SyntheticBenchmarkCase[]> {
  switch (params.method) {
    case "from_tools":
      return generateFromToolsCases({
        schema: params.schema,
        capabilities: params.capabilities,
        options: params.options,
      });
    case "from_trajectory":
      return generateFromTrajectoryCases({
        schema: params.schema,
        trajectoryLogs: params.trajectoryLogs,
        options: params.options,
      });
    case "from_goldens":
      return generateFromGoldensCases({
        schema: params.schema,
        goldens: params.goldens,
        options: params.options,
      });
    case "from_scratch":
    case "hybrid":
      return generateFromScratchCases({
        schema: params.schema,
        options: params.options,
      });
  }
}

export async function generateSyntheticDataset(
  options: SyntheticGenerationOptions,
): Promise<SyntheticPipelineOutput> {
  const resolved = withDefaults(options);
  const domainDir = resolve(resolved.outputRoot, resolved.domain);
  const sqlitePath = resolve(domainDir, `${resolved.domain}.sqlite`);
  const datasetPath = resolve(domainDir, `${resolved.domain}.dataset.json`);
  const casesPath = resolve(domainDir, `${resolved.domain}.cases.json`);

  const schema = await buildSyntheticSchemaAndSqlite({
    options: resolved,
    sqlitePath,
    schema: loadSchema(resolved.schemaPath),
  });

  const capabilities = loadCapabilities(resolved.capabilitiesPath);
  const trajectoryLogs = loadTrajectoryLogs(resolved.trajectoryPath);
  const goldens = loadGoldens(resolved.goldensPath);

  let candidateCases: SyntheticBenchmarkCase[] = [];

  if (resolved.method === "hybrid") {
    const scratchCases = await generateFromScratchCases({
      schema,
      options: resolved,
    });
    const toolCases = await generateFromToolsCases({
      schema,
      capabilities,
      options: resolved,
    });
    const trajectoryCases = await generateFromTrajectoryCases({
      schema,
      trajectoryLogs,
      options: resolved,
    });
    const goldenCases = await generateFromGoldensCases({
      schema,
      goldens:
        goldens.length > 0
          ? goldens
          : toGoldens([...scratchCases, ...toolCases]),
      options: resolved,
    });

    candidateCases = [
      ...scratchCases,
      ...toolCases,
      ...trajectoryCases,
      ...goldenCases,
    ];
  } else {
    candidateCases = await generateCasesForMethod({
      method: resolved.method ?? "from_scratch",
      schema,
      options: resolved,
      capabilities,
      trajectoryLogs,
      goldens,
    });
  }

  candidateCases = dedupeCases(candidateCases);

  let validatedCases = await validateSyntheticCases({
    sqlitePath,
    candidates: candidateCases,
  });

  const targetCounts = getSyntheticTargetCounts(resolved);
  const countsByDifficulty = (
    cases: SyntheticBenchmarkCase[],
  ): Record<SyntheticDifficulty, number> => ({
    easy: cases.filter((item) => item.difficulty === "easy").length,
    medium: cases.filter((item) => item.difficulty === "medium").length,
    hard: cases.filter((item) => item.difficulty === "hard").length,
    ambiguous: cases.filter((item) => item.difficulty === "ambiguous").length,
    adversarial: cases.filter((item) => item.difficulty === "adversarial")
      .length,
  });

  const currentCounts = countsByDifficulty(validatedCases);
  const hasMissing = (Object.keys(targetCounts) as SyntheticDifficulty[]).some(
    (difficulty) => currentCounts[difficulty] < targetCounts[difficulty],
  );

  if (hasMissing) {
    const fallbackCandidates = await generateFromScratchCases({
      schema,
      options: resolved,
      forceFallback: true,
    });
    const fallbackValidated = await validateSyntheticCases({
      sqlitePath,
      candidates: fallbackCandidates,
    });

    const merged = [...validatedCases];
    const seen = new Set(merged.map((item) => item.id));
    const mergedCounts = countsByDifficulty(merged);

    for (const fallbackCase of fallbackValidated) {
      const required = targetCounts[fallbackCase.difficulty];
      if (mergedCounts[fallbackCase.difficulty] >= required) continue;
      let id = fallbackCase.id;
      if (seen.has(id)) {
        let suffix = 1;
        while (seen.has(`${id}__fallback${suffix}`)) {
          suffix += 1;
        }
        id = `${id}__fallback${suffix}`;
      }
      merged.push({
        ...fallbackCase,
        id,
      });
      seen.add(id);
      mergedCounts[fallbackCase.difficulty] += 1;
    }

    validatedCases = merged;
  }

  const enrichedCases = await attachGoldenInsights({
    options: resolved,
    cases: validatedCases,
  });

  const dataset: SyntheticBenchmarkDataset = {
    version: "synthetic-v2",
    domain: resolved.domain,
    createdAt: new Date().toISOString(),
    schema,
    datasource: {
      dbId: resolved.domain,
      rootDir: resolved.outputRoot,
      sqlitePath,
      datasourceId: `synthetic-${resolved.domain}`,
      datasourceName: `synthetic-${resolved.domain}`,
      datasourceProvider: "duckdb",
      datasourceDriver: "duckdb.default",
      datasourceKind: "embedded",
      datasourceConfig: {
        database: resolve(
          process.cwd(),
          ".tmp",
          "internal-agent",
          "bird-single-turn",
          `${resolved.domain}.duckdb`,
        ),
      },
    },
    cases: enrichedCases,
  };

  mkdirSync(domainDir, { recursive: true });
  writeFileSync(datasetPath, `${JSON.stringify(dataset, null, 2)}\n`, "utf8");
  writeFileSync(
    casesPath,
    `${JSON.stringify(dataset.cases, null, 2)}\n`,
    "utf8",
  );

  return {
    dataset,
    datasetPath,
    sqlitePath,
    casesPath,
  };
}
