import postgres from "postgres";
import { readCollection } from "../infrastructure/persistence/json-file-store";

const BATCH_SIZE = 200;

async function readCollectionSafe<T>(filename: string): Promise<T[]> {
  try {
    return await readCollection<T>(filename);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[import-local-to-postgres] Skipping "${filename}": ${message}`);
    return [];
  }
}

type LocalDataset = {
  id: string;
  projectId?: string;
  name: string;
  description: string;
  sourceType?: string;
  sourceMetadata?: Record<string, unknown>;
  currentVersionId?: string | null;
  createdAt: string;
  updatedAt: string;
};

type LocalExample = {
  id: string;
  datasetId: string;
  versionId?: string | null;
  input: string;
  output?: unknown;
  context?: string | null;
  goldenOutput: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
};

type LocalEvalRun = {
  id: string;
  datasetId: string;
  agentVersion: string;
  agentUrl: string;
  metrics: Record<string, unknown>;
  status: string;
  errorMessage?: string | null;
  createdAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
};

type LocalEvalResult = {
  id: string;
  runId: string;
  exampleId: string;
  agentOutput: string;
  metrics: unknown[];
  metadata?: Record<string, unknown>;
  createdAt: string;
};

type BenchmarkMetaRow = {
  runId: string;
  benchmarkMeta: Record<string, unknown>;
};

type LocalConversationDataset = {
  id: string;
  projectId?: string;
  name: string;
  description: string;
  sourceType?: string;
  sourceMetadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

type LocalConversationExample = {
  id: string;
  datasetId: string;
  turns: unknown[];
  metadata?: Record<string, unknown>;
  createdAt: string;
};

function toDate(value: string | null | undefined): Date {
  const date = value ? new Date(value) : new Date(0);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

function toNullableDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toJsonValue(value: unknown): postgres.JSONValue {
  return JSON.parse(JSON.stringify(value ?? null)) as postgres.JSONValue;
}

function normalizeSourceType(value: string | undefined): string {
  return value === "synthetic" || value === "benchmark" ? value : "manual";
}

function buildImportPlan(params: {
  datasets: LocalDataset[];
  examples: LocalExample[];
  evalRuns: LocalEvalRun[];
  evalResults: LocalEvalResult[];
}): {
  datasets: LocalDataset[];
  examples: LocalExample[];
  evalResults: LocalEvalResult[];
  stubDatasetCount: number;
  skippedExamples: number;
  skippedResults: number;
} {
  const datasetsById = new Map(params.datasets.map((dataset) => [dataset.id, dataset]));
  const runDatasetIds = new Set(params.evalRuns.map((run) => run.datasetId));
  const runIds = new Set(params.evalRuns.map((run) => run.id));
  const now = new Date().toISOString();
  let stubDatasetCount = 0;

  for (const datasetId of runDatasetIds) {
    if (datasetsById.has(datasetId)) continue;
    datasetsById.set(datasetId, {
      id: datasetId,
      projectId: "qwery-core",
      name: `imported-dataset-${datasetId.slice(0, 8)}`,
      description: "Auto-created during JSON import for historical eval runs",
      sourceType: "manual",
      sourceMetadata: { importedFrom: "import-local-to-postgres" },
      currentVersionId: null,
      createdAt: now,
      updatedAt: now,
    });
    stubDatasetCount += 1;
  }

  const allowedDatasetIds = new Set(datasetsById.keys());
  const examples = params.examples.filter((example) =>
    allowedDatasetIds.has(example.datasetId),
  );
  const exampleIds = new Set(examples.map((example) => example.id));
  const evalResults = params.evalResults.filter(
    (result) => runIds.has(result.runId) && exampleIds.has(result.exampleId),
  );

  return {
    datasets: Array.from(datasetsById.values()),
    examples,
    evalResults,
    stubDatasetCount,
    skippedExamples: params.examples.length - examples.length,
    skippedResults: params.evalResults.length - evalResults.length,
  };
}

async function columnExists(
  sql: postgres.Sql,
  tableName: string,
  columnName: string,
): Promise<boolean> {
  const rows = await sql<{ exists: boolean }[]>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = ${tableName}
        AND column_name = ${columnName}
    ) AS exists
  `;
  return Boolean(rows[0]?.exists);
}

async function tableExists(sql: postgres.Sql, tableName: string): Promise<boolean> {
  const rows = await sql<{ exists: boolean }[]>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ${tableName}
    ) AS exists
  `;
  return Boolean(rows[0]?.exists);
}

async function importDatasets(params: {
  sql: postgres.Sql;
  datasets: LocalDataset[];
  dryRun: boolean;
}): Promise<number> {
  if (params.datasets.length === 0) return 0;

  const hasProjectId = await columnExists(params.sql, "eval_datasets", "project_id");
  const hasSourceColumns =
    (await columnExists(params.sql, "eval_datasets", "source_type")) &&
    (await columnExists(params.sql, "eval_datasets", "source_metadata")) &&
    (await columnExists(params.sql, "eval_datasets", "current_version_id"));

  if (params.dryRun) return params.datasets.length;

  for (const dataset of params.datasets) {
    const createdAt = toDate(dataset.createdAt);
    const updatedAt = toDate(dataset.updatedAt);
    const projectId = dataset.projectId?.trim() || "default";

    if (hasProjectId && hasSourceColumns) {
      await params.sql`
        INSERT INTO eval_datasets (
          id, project_id, name, description, source_type, source_metadata,
          current_version_id, created_at, updated_at
        )
        VALUES (
          ${dataset.id}, ${projectId}, ${dataset.name}, ${dataset.description},
          ${normalizeSourceType(dataset.sourceType)},
          ${params.sql.json(toJsonValue(dataset.sourceMetadata ?? {}))},
          ${dataset.currentVersionId ?? null}, ${createdAt}, ${updatedAt}
        )
        ON CONFLICT (id) DO UPDATE SET
          project_id = EXCLUDED.project_id,
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          source_type = EXCLUDED.source_type,
          source_metadata = EXCLUDED.source_metadata,
          current_version_id = EXCLUDED.current_version_id,
          updated_at = EXCLUDED.updated_at
      `;
    } else if (hasProjectId) {
      await params.sql`
        INSERT INTO eval_datasets (id, project_id, name, description, created_at, updated_at)
        VALUES (${dataset.id}, ${projectId}, ${dataset.name}, ${dataset.description}, ${createdAt}, ${updatedAt})
        ON CONFLICT (id) DO UPDATE SET
          project_id = EXCLUDED.project_id,
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          updated_at = EXCLUDED.updated_at
      `;
    } else {
      await params.sql`
        INSERT INTO eval_datasets (id, name, description, created_at, updated_at)
        VALUES (${dataset.id}, ${dataset.name}, ${dataset.description}, ${createdAt}, ${updatedAt})
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          updated_at = EXCLUDED.updated_at
      `;
    }
  }

  return params.datasets.length;
}

async function importExamples(params: {
  sql: postgres.Sql;
  examples: LocalExample[];
  dryRun: boolean;
}): Promise<number> {
  if (params.examples.length === 0) return 0;
  if (params.dryRun) return params.examples.length;

  const hasVersionColumns =
    (await columnExists(params.sql, "eval_dataset_examples", "version_id")) &&
    (await columnExists(params.sql, "eval_dataset_examples", "output"));

  let imported = 0;
  for (let offset = 0; offset < params.examples.length; offset += BATCH_SIZE) {
    const batch = params.examples.slice(offset, offset + BATCH_SIZE);
    for (const example of batch) {
      const createdAt = toDate(example.createdAt);
      if (hasVersionColumns) {
        await params.sql`
          INSERT INTO eval_dataset_examples (
            id, dataset_id, version_id, input, output, context, golden_output, metadata, created_at
          )
          VALUES (
            ${example.id}, ${example.datasetId}, ${example.versionId ?? null},
            ${example.input}, ${params.sql.json(toJsonValue(example.output ?? null))},
            ${example.context ?? null}, ${example.goldenOutput},
            ${params.sql.json(toJsonValue(example.metadata ?? {}))}, ${createdAt}
          )
          ON CONFLICT (id) DO UPDATE SET
            dataset_id = EXCLUDED.dataset_id,
            version_id = EXCLUDED.version_id,
            input = EXCLUDED.input,
            output = EXCLUDED.output,
            context = EXCLUDED.context,
            golden_output = EXCLUDED.golden_output,
            metadata = EXCLUDED.metadata
        `;
      } else {
        await params.sql`
          INSERT INTO eval_dataset_examples (
            id, dataset_id, input, context, golden_output, metadata, created_at
          )
          VALUES (
            ${example.id}, ${example.datasetId}, ${example.input},
            ${example.context ?? null}, ${example.goldenOutput},
            ${params.sql.json(toJsonValue(example.metadata ?? {}))}, ${createdAt}
          )
          ON CONFLICT (id) DO UPDATE SET
            dataset_id = EXCLUDED.dataset_id,
            input = EXCLUDED.input,
            context = EXCLUDED.context,
            golden_output = EXCLUDED.golden_output,
            metadata = EXCLUDED.metadata
        `;
      }
      imported += 1;
    }
    console.log(
      `[import-local-to-postgres] examples ${Math.min(offset + batch.length, params.examples.length)}/${params.examples.length}`,
    );
  }

  return imported;
}

async function importEvalRuns(params: {
  sql: postgres.Sql;
  runs: LocalEvalRun[];
  dryRun: boolean;
}): Promise<number> {
  if (params.runs.length === 0) return 0;
  if (params.dryRun) return params.runs.length;

  for (const run of params.runs) {
    await params.sql`
      INSERT INTO eval_runs (
        id, dataset_id, agent_version, agent_url, metrics, status,
        error_message, created_at, started_at, completed_at
      )
      VALUES (
        ${run.id}, ${run.datasetId}, ${run.agentVersion}, ${run.agentUrl},
        ${params.sql.json(toJsonValue(run.metrics ?? {}))}, ${run.status},
        ${run.errorMessage ?? null}, ${toDate(run.createdAt)},
        ${toNullableDate(run.startedAt)}, ${toNullableDate(run.completedAt)}
      )
      ON CONFLICT (id) DO UPDATE SET
        dataset_id = EXCLUDED.dataset_id,
        agent_version = EXCLUDED.agent_version,
        agent_url = EXCLUDED.agent_url,
        metrics = EXCLUDED.metrics,
        status = EXCLUDED.status,
        error_message = EXCLUDED.error_message,
        started_at = EXCLUDED.started_at,
        completed_at = EXCLUDED.completed_at
    `;
  }

  return params.runs.length;
}

async function importEvalResults(params: {
  sql: postgres.Sql;
  results: LocalEvalResult[];
  dryRun: boolean;
}): Promise<number> {
  if (params.results.length === 0) return 0;
  if (params.dryRun) return params.results.length;

  const hasMetadata = await columnExists(params.sql, "eval_results", "metadata");
  let imported = 0;

  for (let offset = 0; offset < params.results.length; offset += BATCH_SIZE) {
    const batch = params.results.slice(offset, offset + BATCH_SIZE);
    for (const result of batch) {
      const createdAt = toDate(result.createdAt);
      if (hasMetadata) {
        await params.sql`
          INSERT INTO eval_results (
            id, run_id, example_id, agent_output, metrics, metadata, created_at
          )
          VALUES (
            ${result.id}, ${result.runId}, ${result.exampleId}, ${result.agentOutput},
            ${params.sql.json(toJsonValue(result.metrics ?? []))},
            ${params.sql.json(toJsonValue(result.metadata ?? {}))}, ${createdAt}
          )
          ON CONFLICT (id) DO UPDATE SET
            run_id = EXCLUDED.run_id,
            example_id = EXCLUDED.example_id,
            agent_output = EXCLUDED.agent_output,
            metrics = EXCLUDED.metrics,
            metadata = EXCLUDED.metadata
        `;
      } else {
        await params.sql`
          INSERT INTO eval_results (
            id, run_id, example_id, agent_output, metrics, created_at
          )
          VALUES (
            ${result.id}, ${result.runId}, ${result.exampleId}, ${result.agentOutput},
            ${params.sql.json(toJsonValue(result.metrics ?? []))}, ${createdAt}
          )
          ON CONFLICT (id) DO UPDATE SET
            run_id = EXCLUDED.run_id,
            example_id = EXCLUDED.example_id,
            agent_output = EXCLUDED.agent_output,
            metrics = EXCLUDED.metrics
        `;
      }
      imported += 1;
    }
    console.log(
      `[import-local-to-postgres] results ${Math.min(offset + batch.length, params.results.length)}/${params.results.length}`,
    );
  }

  return imported;
}

async function importBenchmarkMeta(params: {
  sql: postgres.Sql;
  rows: BenchmarkMetaRow[];
  dryRun: boolean;
}): Promise<number> {
  if (params.rows.length === 0) return 0;

  const hasBenchmarkMeta = await columnExists(params.sql, "eval_runs", "benchmark_meta");
  if (!hasBenchmarkMeta) {
    console.warn("[import-local-to-postgres] benchmark_meta column missing — skipped");
    return 0;
  }
  if (params.dryRun) return params.rows.length;

  let updated = 0;
  for (const row of params.rows) {
    const result = await params.sql`
      UPDATE eval_runs
      SET benchmark_meta = ${params.sql.json(toJsonValue(row.benchmarkMeta))}
      WHERE id = ${row.runId}
    `;
    if (result.count > 0) updated += 1;
  }

  return updated;
}

async function importConversationDatasets(params: {
  sql: postgres.Sql;
  datasets: LocalConversationDataset[];
  dryRun: boolean;
}): Promise<number> {
  if (params.datasets.length === 0) return 0;
  if (params.dryRun) return params.datasets.length;

  const hasProjectId = await columnExists(
    params.sql,
    "conversation_datasets",
    "project_id",
  );
  const hasSourceColumns =
    (await columnExists(params.sql, "conversation_datasets", "source_type")) &&
    (await columnExists(params.sql, "conversation_datasets", "source_metadata"));

  for (const dataset of params.datasets) {
    const createdAt = toDate(dataset.createdAt);
    const updatedAt = toDate(dataset.updatedAt);
    const projectId = dataset.projectId?.trim() || "default";

    if (hasProjectId && hasSourceColumns) {
      await params.sql`
        INSERT INTO conversation_datasets (
          id, project_id, name, description, source_type, source_metadata, created_at, updated_at
        )
        VALUES (
          ${dataset.id}, ${projectId}, ${dataset.name}, ${dataset.description},
          ${dataset.sourceType ?? "manual"},
          ${params.sql.json(toJsonValue(dataset.sourceMetadata ?? {}))},
          ${createdAt}, ${updatedAt}
        )
        ON CONFLICT (id) DO UPDATE SET
          project_id = EXCLUDED.project_id,
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          source_type = EXCLUDED.source_type,
          source_metadata = EXCLUDED.source_metadata,
          updated_at = EXCLUDED.updated_at
      `;
    } else if (hasProjectId) {
      await params.sql`
        INSERT INTO conversation_datasets (id, project_id, name, description, created_at, updated_at)
        VALUES (${dataset.id}, ${projectId}, ${dataset.name}, ${dataset.description}, ${createdAt}, ${updatedAt})
        ON CONFLICT (id) DO UPDATE SET
          project_id = EXCLUDED.project_id,
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          updated_at = EXCLUDED.updated_at
      `;
    } else {
      await params.sql`
        INSERT INTO conversation_datasets (id, name, description, created_at, updated_at)
        VALUES (${dataset.id}, ${dataset.name}, ${dataset.description}, ${createdAt}, ${updatedAt})
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          updated_at = EXCLUDED.updated_at
      `;
    }
  }

  return params.datasets.length;
}

async function importConversationExamples(params: {
  sql: postgres.Sql;
  examples: LocalConversationExample[];
  dryRun: boolean;
}): Promise<number> {
  if (params.examples.length === 0) return 0;
  if (params.dryRun) return params.examples.length;

  for (const example of params.examples) {
    await params.sql`
      INSERT INTO conversation_examples (id, dataset_id, turns, metadata, created_at)
      VALUES (
        ${example.id}, ${example.datasetId},
        ${params.sql.json(toJsonValue(example.turns ?? []))},
        ${params.sql.json(toJsonValue(example.metadata ?? {}))},
        ${toDate(example.createdAt)}
      )
      ON CONFLICT (id) DO UPDATE SET
        dataset_id = EXCLUDED.dataset_id,
        turns = EXCLUDED.turns,
        metadata = EXCLUDED.metadata
    `;
  }

  return params.examples.length;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const databaseUrl = process.env["DATABASE_URL"]?.trim();
  if (!databaseUrl) {
    throw new Error(
      "[import-local-to-postgres] DATABASE_URL is required to import JSON data into Postgres.",
    );
  }

  const [
    datasets,
    examples,
    evalRuns,
    evalResults,
    benchmarkMetaRows,
    conversationDatasets,
    conversationExamples,
    conversationEvalRuns,
    conversationEvalResults,
  ] = await Promise.all([
    readCollectionSafe<LocalDataset>("datasets.json"),
    readCollectionSafe<LocalExample>("examples.json"),
    readCollectionSafe<LocalEvalRun>("evaluation-runs.json"),
    readCollectionSafe<LocalEvalResult>("evaluation-results.json"),
    readCollectionSafe<BenchmarkMetaRow>("benchmark-meta.json"),
    readCollectionSafe<LocalConversationDataset>("conversation-datasets.json"),
    readCollectionSafe<LocalConversationExample>("conversation-examples.json"),
    readCollectionSafe<LocalEvalRun>("conversation-eval-runs.json"),
    readCollectionSafe<LocalEvalResult>("conversation-eval-results.json"),
  ]);

  console.log("[import-local-to-postgres] Loaded JSON collections");
  console.log(`  datasets: ${datasets.length}`);
  console.log(`  examples: ${examples.length}`);
  console.log(`  evaluation runs: ${evalRuns.length}`);
  console.log(`  evaluation results: ${evalResults.length}`);
  console.log(`  benchmark meta rows: ${benchmarkMetaRows.length}`);
  console.log(`  conversation datasets: ${conversationDatasets.length}`);
  console.log(`  conversation examples: ${conversationExamples.length}`);
  console.log(`  conversation eval runs: ${conversationEvalRuns.length}`);
  console.log(`  conversation eval results: ${conversationEvalResults.length}`);

  const plan = buildImportPlan({
    datasets,
    examples,
    evalRuns,
    evalResults,
  });
  console.log(`  stub datasets to create: ${plan.stubDatasetCount}`);
  console.log(`  examples after filter: ${plan.examples.length}`);
  console.log(`  results after filter: ${plan.evalResults.length}`);
  console.log(`  skipped orphan examples: ${plan.skippedExamples}`);
  console.log(`  skipped orphan results: ${plan.skippedResults}`);

  if (dryRun) {
    console.log("[import-local-to-postgres] Dry run — no writes performed");
    return;
  }

  const sql = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    connect_timeout: 15,
    idle_timeout: 5,
  });

  try {
    const requiredTables = [
      "eval_datasets",
      "eval_dataset_examples",
      "eval_runs",
      "eval_results",
    ] as const;
    for (const tableName of requiredTables) {
      if (!(await tableExists(sql, tableName))) {
        throw new Error(
          `[import-local-to-postgres] Missing table "${tableName}". Run db:migrate first.`,
        );
      }
    }

    const datasetCount = await importDatasets({ sql, datasets: plan.datasets, dryRun });
    console.log(`[import-local-to-postgres] datasets upserted: ${datasetCount}`);

    const exampleCount = await importExamples({ sql, examples: plan.examples, dryRun });
    console.log(`[import-local-to-postgres] examples upserted: ${exampleCount}`);

    const runCount = await importEvalRuns({ sql, runs: evalRuns, dryRun });
    console.log(`[import-local-to-postgres] evaluation runs upserted: ${runCount}`);

    const resultCount = await importEvalResults({
      sql,
      results: plan.evalResults,
      dryRun,
    });
    console.log(`[import-local-to-postgres] evaluation results upserted: ${resultCount}`);

    const benchmarkCount = await importBenchmarkMeta({
      sql,
      rows: benchmarkMetaRows,
      dryRun,
    });
    console.log(
      `[import-local-to-postgres] benchmark_meta updated: ${benchmarkCount}/${benchmarkMetaRows.length}`,
    );

    if (await tableExists(sql, "conversation_datasets")) {
      const conversationDatasetCount = await importConversationDatasets({
        sql,
        datasets: conversationDatasets,
        dryRun,
      });
      console.log(
        `[import-local-to-postgres] conversation datasets upserted: ${conversationDatasetCount}`,
      );
    }

    if (await tableExists(sql, "conversation_examples")) {
      const conversationExampleCount = await importConversationExamples({
        sql,
        examples: conversationExamples,
        dryRun,
      });
      console.log(
        `[import-local-to-postgres] conversation examples upserted: ${conversationExampleCount}`,
      );
    }

    if (conversationEvalRuns.length > 0 && (await tableExists(sql, "conversation_eval_runs"))) {
      for (const run of conversationEvalRuns) {
        await sql`
          INSERT INTO conversation_eval_runs (
            id, dataset_id, agent_version, per_turn_metrics, conversation_metrics,
            status, error_message, created_at, started_at, completed_at
          )
          VALUES (
            ${run.id}, ${run.datasetId}, ${run.agentVersion},
            ${sql.json(toJsonValue(run.metrics ?? {}))},
            ${sql.json(toJsonValue([]))},
            ${run.status}, ${run.errorMessage ?? null},
            ${toDate(run.createdAt)}, ${toNullableDate(run.startedAt)},
            ${toNullableDate(run.completedAt)}
          )
          ON CONFLICT (id) DO UPDATE SET
            dataset_id = EXCLUDED.dataset_id,
            agent_version = EXCLUDED.agent_version,
            per_turn_metrics = EXCLUDED.per_turn_metrics,
            status = EXCLUDED.status,
            error_message = EXCLUDED.error_message,
            started_at = EXCLUDED.started_at,
            completed_at = EXCLUDED.completed_at
        `;
      }
      console.log(
        `[import-local-to-postgres] conversation eval runs upserted: ${conversationEvalRuns.length}`,
      );
    }

    if (
      conversationEvalResults.length > 0 &&
      (await tableExists(sql, "conversation_eval_results"))
    ) {
      for (const result of conversationEvalResults) {
        await sql`
          INSERT INTO conversation_eval_results (
            id, run_id, example_id, turns, conversation_metrics,
            overall_score, passed, error, created_at
          )
          VALUES (
            ${result.id}, ${result.runId}, ${result.exampleId},
            ${sql.json(toJsonValue([]))},
            ${sql.json(toJsonValue(result.metrics ?? []))},
            ${0}, ${false}, ${null}, ${toDate(result.createdAt)}
          )
          ON CONFLICT (id) DO NOTHING
        `;
      }
      console.log(
        `[import-local-to-postgres] conversation eval results upserted: ${conversationEvalResults.length}`,
      );
    }

    console.log("[import-local-to-postgres] Import complete");
  } finally {
    await sql.end({ timeout: 5 });
  }
}

await main();
