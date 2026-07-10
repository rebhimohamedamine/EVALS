import postgres from "postgres";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Annotation } from "../annotation/annotation.model";
import type { AnnotationConfig } from "../annotation/annotation.model";
import type { AnnotationQueue } from "../annotation/annotation-queue.model";
import type { AlertHistoryEntry, AlertRule } from "../domain/alert-rule";
import type {
  EvalConnector,
  EvalPipeline,
  EvalPipelineRunRecord,
} from "../domain/nocode-pipeline";
import type { RepositoryExperimentRun } from "../domain/repository-experiments";
import {
  getDataDir,
  readCollection,
} from "../infrastructure/persistence/json-file-store";
import type { SavedTraceEval } from "../infrastructure/persistence/trace-eval.store";
import { listRepositoryExperimentRuns } from "../infrastructure/persistence/repository-experiment-run.store";
import { toJsonValue, sqlNull, resolveRepositoryExperimentDatasetId, resolveRepositoryExperimentExecution } from "../infrastructure/persistence/postgres-helpers";

async function readCollectionSafe<T>(filename: string): Promise<T[]> {
  try {
    return await readCollection<T>(filename);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[import-json-stores-to-postgres] Skipping "${filename}": ${message}`);
    return [];
  }
}

async function tableExists(sql: postgres.Sql, tableName: string): Promise<boolean> {
  const [row] = await sql<{ exists: boolean }[]>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ${tableName}
    ) AS exists
  `;
  return Boolean(row?.exists);
}

async function readJsonFiles<T>(dir: string): Promise<T[]> {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const rows: T[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    try {
      rows.push(JSON.parse(await readFile(join(dir, entry.name), "utf8")) as T);
    } catch {
      // skip corrupt files
    }
  }
  return rows;
}

async function importAnnotations(sql: postgres.Sql, rows: Annotation[]): Promise<number> {
  for (const row of rows) {
    await sql`
      INSERT INTO annotations (
        id, trace_id, span_id, type, key, value, metadata,
        created_at, updated_at, deleted_at, created_by
      ) VALUES (
        ${row.id},
        ${row.trace_id},
        ${row.span_id ?? null},
        ${row.type},
        ${row.key},
        ${sql.json(toJsonValue(row.value))},
        ${sql.json(toJsonValue(row.metadata ?? {}))},
        ${row.created_at},
        ${row.updated_at ?? null},
        ${row.deleted_at ?? null},
        ${row.created_by}
      )
      ON CONFLICT (id) DO UPDATE SET
        trace_id = EXCLUDED.trace_id,
        span_id = EXCLUDED.span_id,
        type = EXCLUDED.type,
        key = EXCLUDED.key,
        value = EXCLUDED.value,
        metadata = EXCLUDED.metadata,
        updated_at = EXCLUDED.updated_at,
        deleted_at = EXCLUDED.deleted_at
    `;
  }
  return rows.length;
}

async function importAnnotationConfig(
  sql: postgres.Sql,
  configs: AnnotationConfig[],
): Promise<number> {
  if (configs.length === 0) return 0;
  const config = configs[0]!;
  await sql`
    INSERT INTO annotation_config (project_id, version, annotation_types, updated_at)
    VALUES (
      'default',
      ${config.version ?? null},
      ${sql.json(toJsonValue(config.annotation_types))},
      NOW()
    )
    ON CONFLICT (project_id) DO UPDATE SET
      version = EXCLUDED.version,
      annotation_types = EXCLUDED.annotation_types,
      updated_at = EXCLUDED.updated_at
  `;
  return 1;
}

async function importAnnotationQueues(
  sql: postgres.Sql,
  queues: AnnotationQueue[],
): Promise<number> {
  for (const queue of queues) {
    await sql`
      INSERT INTO annotation_queues (id, project_id, name, description, created_at, updated_at)
      VALUES (
        ${queue.id},
        ${queue.projectId},
        ${queue.name},
        ${queue.description ?? ""},
        ${queue.createdAt},
        ${queue.updatedAt}
      )
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        updated_at = EXCLUDED.updated_at
    `;
    await sql`DELETE FROM annotation_queue_items WHERE queue_id = ${queue.id}`;
    for (const item of queue.items) {
      await sql`
        INSERT INTO annotation_queue_items (
          queue_id, trace_id, span_id, status, assigned_at, reviewed_at, reviewed_by
        ) VALUES (
          ${queue.id},
          ${item.traceId},
          ${item.spanId ?? ""},
          ${item.status},
          ${item.assignedAt},
          ${item.reviewedAt ?? null},
          ${item.reviewedBy ?? null}
        )
      `;
    }
  }
  return queues.length;
}

async function importAlertRules(sql: postgres.Sql, rules: AlertRule[]): Promise<number> {
  for (const rule of rules) {
    await sql`
      INSERT INTO alert_rules (
        id, project_id, stream_id, name, severity, window_minutes, enabled,
        trigger_type, webhook_url, score_threshold, conditions, created_at, updated_at
      ) VALUES (
        ${rule.id},
        ${rule.projectId},
        ${rule.streamId},
        ${rule.name},
        ${rule.severity},
        ${rule.windowMinutes},
        ${rule.enabled},
        ${rule.triggerType ?? null},
        ${rule.webhookUrl ?? null},
        ${rule.scoreThreshold ?? null},
        ${sql.json(toJsonValue(rule.conditions))},
        ${rule.createdAt},
        ${rule.updatedAt}
      )
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        severity = EXCLUDED.severity,
        window_minutes = EXCLUDED.window_minutes,
        enabled = EXCLUDED.enabled,
        trigger_type = EXCLUDED.trigger_type,
        webhook_url = EXCLUDED.webhook_url,
        score_threshold = EXCLUDED.score_threshold,
        conditions = EXCLUDED.conditions,
        updated_at = EXCLUDED.updated_at
    `;
  }
  return rules.length;
}

async function importAlertHistory(
  sql: postgres.Sql,
  rows: AlertHistoryEntry[],
): Promise<number> {
  for (const entry of rows) {
    await sql`
      INSERT INTO alert_history (
        id, rule_id, project_id, stream_id, trigger_type, message,
        payload, fired_at, webhook_status, webhook_error
      ) VALUES (
        ${entry.id},
        ${entry.ruleId},
        ${entry.projectId},
        ${entry.streamId},
        ${entry.triggerType},
        ${entry.message},
        ${sql.json(toJsonValue(entry.payload))},
        ${entry.firedAt},
        ${entry.webhookStatus ?? null},
        ${entry.webhookError ?? null}
      )
      ON CONFLICT (id) DO NOTHING
    `;
  }
  return rows.length;
}

async function importConnectors(sql: postgres.Sql, rows: EvalConnector[]): Promise<number> {
  for (const row of rows) {
    await sql`
      INSERT INTO eval_connectors (id, project_id, name, type, config, created_at, updated_at)
      VALUES (
        ${row.id},
        ${row.projectId},
        ${row.name},
        ${row.type},
        ${sql.json(toJsonValue(row.config))},
        ${new Date(row.createdAt).toISOString()},
        ${new Date(row.updatedAt).toISOString()}
      )
      ON CONFLICT (id) DO UPDATE SET
        project_id = EXCLUDED.project_id,
        name = EXCLUDED.name,
        config = EXCLUDED.config,
        updated_at = EXCLUDED.updated_at
    `;
  }
  return rows.length;
}

async function importPipelines(sql: postgres.Sql, rows: EvalPipeline[]): Promise<number> {
  for (const row of rows) {
    await sql`
      INSERT INTO eval_pipelines (
        id, project_id, name, description, nodes, edges, created_at, updated_at
      ) VALUES (
        ${row.id},
        ${row.projectId},
        ${row.name},
        ${row.description},
        ${sql.json(toJsonValue(row.nodes))},
        ${sql.json(toJsonValue(row.edges))},
        ${new Date(row.createdAt).toISOString()},
        ${new Date(row.updatedAt).toISOString()}
      )
      ON CONFLICT (id) DO UPDATE SET
        project_id = EXCLUDED.project_id,
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        nodes = EXCLUDED.nodes,
        edges = EXCLUDED.edges,
        updated_at = EXCLUDED.updated_at
    `;
  }
  return rows.length;
}

async function importPipelineRuns(
  sql: postgres.Sql,
  rows: EvalPipelineRunRecord[],
): Promise<{ imported: number; skipped: number }> {
  let imported = 0;
  let skipped = 0;

  for (const row of rows) {
    try {
      await sql`
        INSERT INTO eval_pipeline_runs (
          run_id, pipeline_id, connector_id, dataset_id, project_id, status,
          total, passed, failed, avg_score, pipeline_snapshot, node_executions, created_at
        ) VALUES (
          ${row.runId},
          ${row.pipelineId},
          ${row.connectorId},
          ${row.datasetId},
          ${row.projectId},
          ${row.status ?? null},
          ${row.total ?? null},
          ${row.passed ?? null},
          ${row.failed ?? null},
          ${row.avgScore ?? null},
          ${row.pipelineSnapshot ? sql.json(toJsonValue(row.pipelineSnapshot)) : null},
          ${sql.json(toJsonValue(row.nodeExecutions ?? []))},
          ${new Date(row.createdAt).toISOString()}
        )
        ON CONFLICT (run_id) DO UPDATE SET
          status = EXCLUDED.status,
          total = EXCLUDED.total,
          passed = EXCLUDED.passed,
          failed = EXCLUDED.failed,
          avg_score = EXCLUDED.avg_score,
          pipeline_snapshot = EXCLUDED.pipeline_snapshot,
          node_executions = EXCLUDED.node_executions
      `;
      imported += 1;
    } catch (error) {
      skipped += 1;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(
        `[import-json-stores-to-postgres] Skipped pipeline run ${row.runId}: ${message}`,
      );
    }
  }

  return { imported, skipped };
}

async function importTraceEvals(sql: postgres.Sql, rows: SavedTraceEval[]): Promise<number> {
  for (const row of rows) {
    await sql`
      INSERT INTO trace_evals (
        trace_id, metrics, score, passed, agent_output, golden_output,
        input_preview, error, saved_at
      ) VALUES (
        ${row.traceId},
        ${sql.json(toJsonValue(row.metrics))},
        ${row.score},
        ${row.passed},
        ${row.agentOutput},
        ${row.goldenOutput},
        ${row.inputPreview},
        ${row.error ?? null},
        ${row.savedAt}
      )
      ON CONFLICT (trace_id) DO UPDATE SET
        metrics = EXCLUDED.metrics,
        score = EXCLUDED.score,
        passed = EXCLUDED.passed,
        agent_output = EXCLUDED.agent_output,
        golden_output = EXCLUDED.golden_output,
        input_preview = EXCLUDED.input_preview,
        error = EXCLUDED.error,
        saved_at = EXCLUDED.saved_at
    `;
  }
  return rows.length;
}

async function importRepositoryExperimentRun(
  sql: postgres.Sql,
  run: RepositoryExperimentRun,
): Promise<void> {
  await sql`
    INSERT INTO repository_experiment_runs (
      id, repository_id, experiment_id, dataset_id, dataset_name, status,
      primary_metric, metrics, guardrails, guardrail_config, execution,
      runtime, adapter, prepare, server, eval, metric_config, model,
      keep_worktrees, manifest, comparison, case_comparisons, guardrail_results,
      dataset_snapshot, created_at, started_at, completed_at, error_message
    ) VALUES (
      ${run.id},
      ${run.repositoryId},
      ${run.experimentId},
      ${resolveRepositoryExperimentDatasetId(run)},
      ${run.datasetName},
      ${run.status},
      ${sql.json(toJsonValue(run.primaryMetric))},
      ${sql.json(toJsonValue(run.metrics))},
      ${sql.json(toJsonValue(run.guardrails))},
      ${run.guardrailConfig ? sql.json(toJsonValue(run.guardrailConfig)) : null},
      ${sql.json(toJsonValue(resolveRepositoryExperimentExecution(run)))},
      ${run.runtime ? sql.json(toJsonValue(run.runtime)) : null},
      ${run.adapter ? sql.json(toJsonValue(run.adapter)) : null},
      ${run.prepare ? sql.json(toJsonValue(run.prepare)) : null},
      ${run.server ? sql.json(toJsonValue(run.server)) : null},
      ${run.eval ? sql.json(toJsonValue(run.eval)) : null},
      ${run.metricConfig ? sql.json(toJsonValue(run.metricConfig)) : null},
      ${sqlNull(run.model)},
      ${run.keepWorktrees ?? false},
      ${run.manifest ? sql.json(toJsonValue(run.manifest)) : null},
      ${run.comparison ? sql.json(toJsonValue(run.comparison)) : null},
      ${run.caseComparisons ? sql.json(toJsonValue(run.caseComparisons)) : null},
      ${run.guardrailResults ? sql.json(toJsonValue(run.guardrailResults)) : null},
      ${null},
      ${run.createdAt},
      ${sqlNull(run.startedAt)},
      ${sqlNull(run.completedAt)},
      ${sqlNull(run.errorMessage)}
    )
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      comparison = EXCLUDED.comparison,
      case_comparisons = EXCLUDED.case_comparisons,
      guardrail_results = EXCLUDED.guardrail_results,
      manifest = EXCLUDED.manifest,
      completed_at = EXCLUDED.completed_at,
      error_message = EXCLUDED.error_message
  `;

  for (const variant of run.variants) {
    await sql`
      INSERT INTO repository_experiment_variants (
        run_id, variant_id, label, git_ref, git_sha, status, result,
        repetition_results, logs, payload, started_at, completed_at, error_message
      ) VALUES (
        ${run.id},
        ${variant.variantId},
        ${sqlNull(variant.label)},
        ${sqlNull(variant.gitRef)},
        ${sqlNull(variant.gitSha)},
        ${variant.status},
        ${variant.result ? sql.json(toJsonValue(variant.result)) : null},
        ${variant.repetitionResults ? sql.json(toJsonValue(variant.repetitionResults)) : null},
        ${sql.json(toJsonValue(variant.logs))},
        ${sql.json(toJsonValue(variant))},
        ${sqlNull(variant.startedAt)},
        ${sqlNull(variant.completedAt)},
        ${sqlNull(variant.errorMessage)}
      )
      ON CONFLICT (run_id, variant_id) DO UPDATE SET
        status = EXCLUDED.status,
        result = EXCLUDED.result,
        repetition_results = EXCLUDED.repetition_results,
        logs = EXCLUDED.logs,
        completed_at = EXCLUDED.completed_at,
        error_message = EXCLUDED.error_message
    `;
  }

  if (run.datasetSnapshotPath && existsSync(run.datasetSnapshotPath)) {
    try {
      const snapshot = JSON.parse(
        await readFile(run.datasetSnapshotPath, "utf8"),
      ) as unknown;
      await sql`
        UPDATE repository_experiment_runs
        SET dataset_snapshot = ${sql.json(toJsonValue(snapshot))}
        WHERE id = ${run.id}
      `;
    } catch {
      // skip invalid snapshot files
    }
  }
}

async function loadTraceEvalFiles(): Promise<SavedTraceEval[]> {
  const dir = join(getDataDir(), "traces", "trace-evals");
  const legacyDir = join(getDataDir(), "trace-evals");
  const rows: SavedTraceEval[] = [];
  for (const sourceDir of [dir, legacyDir]) {
    if (!existsSync(sourceDir)) continue;
    const files = await readJsonFiles<SavedTraceEval>(sourceDir);
    rows.push(...files);
  }
  return Array.from(new Map(rows.map((row) => [row.traceId, row])).values());
}

async function loadPipelineRuns(): Promise<EvalPipelineRunRecord[]> {
  const executionsDir = join(getDataDir(), "pipelines", "executions");
  const legacy = await readCollectionSafe<EvalPipelineRunRecord>("eval-pipeline-runs.json");
  const individual = await readJsonFiles<EvalPipelineRunRecord>(executionsDir);
  return Array.from(
    new Map([...legacy, ...individual].map((run) => [run.runId, run])).values(),
  );
}

async function loadPipelines(): Promise<EvalPipeline[]> {
  const legacy = await readCollectionSafe<EvalPipeline>("eval-pipelines.json");
  const individual = await readJsonFiles<EvalPipeline>(
    join(getDataDir(), "pipelines", "pipelines"),
  );
  return Array.from(
    new Map([...legacy, ...individual].map((pipeline) => [pipeline.id, pipeline])).values(),
  );
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const databaseUrl = process.env["DATABASE_URL"]?.trim();
  if (!databaseUrl) {
    throw new Error(
      "[import-json-stores-to-postgres] DATABASE_URL is required to import JSON stores into Postgres.",
    );
  }

  const [
    annotations,
    annotationConfigs,
    annotationQueues,
    alertRules,
    alertHistory,
    connectors,
    pipelines,
    pipelineRuns,
    traceEvals,
    repositoryRuns,
  ] = await Promise.all([
    readCollectionSafe<Annotation>("annotations.json"),
    readCollectionSafe<AnnotationConfig>("annotation-config.json"),
    readCollectionSafe<AnnotationQueue>("annotation-queues.json"),
    readCollectionSafe<AlertRule>("alert-rules.json"),
    readCollectionSafe<AlertHistoryEntry>("alert-history.json"),
    readCollectionSafe<EvalConnector>("eval-connectors.json"),
    loadPipelines(),
    loadPipelineRuns(),
    loadTraceEvalFiles(),
    listRepositoryExperimentRuns(),
  ]);

  console.log("[import-json-stores-to-postgres] Loaded JSON stores");
  console.log(`  annotations: ${annotations.length}`);
  console.log(`  annotation config rows: ${annotationConfigs.length}`);
  console.log(`  annotation queues: ${annotationQueues.length}`);
  console.log(`  alert rules: ${alertRules.length}`);
  console.log(`  alert history: ${alertHistory.length}`);
  console.log(`  connectors: ${connectors.length}`);
  console.log(`  pipelines: ${pipelines.length}`);
  console.log(`  pipeline runs: ${pipelineRuns.length}`);
  console.log(`  trace evals: ${traceEvals.length}`);
  console.log(`  repository experiment runs: ${repositoryRuns.length}`);

  if (dryRun) {
    console.log("[import-json-stores-to-postgres] Dry run — no writes performed");
    return;
  }

  const sql = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    connect_timeout: 15,
    idle_timeout: 5,
  });

  const requiredTables = [
    "annotations",
    "annotation_config",
    "annotation_queues",
    "annotation_queue_items",
    "alert_rules",
    "alert_history",
    "eval_connectors",
    "eval_pipelines",
    "eval_pipeline_runs",
    "trace_evals",
    "repository_experiment_runs",
    "repository_experiment_variants",
    "red_team_runs",
  ] as const;

  try {
    for (const tableName of requiredTables) {
      if (!(await tableExists(sql, tableName))) {
        throw new Error(
          `[import-json-stores-to-postgres] Missing table "${tableName}". Run db:migrate first.`,
        );
      }
    }

    console.log(`  annotations upserted: ${await importAnnotations(sql, annotations)}`);
    console.log(
      `  annotation config upserted: ${await importAnnotationConfig(sql, annotationConfigs)}`,
    );
    console.log(
      `  annotation queues upserted: ${await importAnnotationQueues(sql, annotationQueues)}`,
    );
    console.log(`  alert rules upserted: ${await importAlertRules(sql, alertRules)}`);
    console.log(`  alert history upserted: ${await importAlertHistory(sql, alertHistory)}`);
    console.log(`  connectors upserted: ${await importConnectors(sql, connectors)}`);
    console.log(`  pipelines upserted: ${await importPipelines(sql, pipelines)}`);
    const pipelineRunResult = await importPipelineRuns(sql, pipelineRuns);
    console.log(
      `  pipeline runs upserted: ${pipelineRunResult.imported}/${pipelineRuns.length}` +
        (pipelineRunResult.skipped > 0
          ? ` (${pipelineRunResult.skipped} skipped)`
          : ""),
    );
    console.log(`  trace evals upserted: ${await importTraceEvals(sql, traceEvals)}`);

    let importedRuns = 0;
    let skippedRuns = 0;
    for (const run of repositoryRuns) {
      try {
        await importRepositoryExperimentRun(sql, run);
        importedRuns += 1;
      } catch (error) {
        skippedRuns += 1;
        const message = error instanceof Error ? error.message : String(error);
        console.warn(
          `[import-json-stores-to-postgres] Skipped repository experiment run ${run.id}: ${message}`,
        );
      }
    }
    console.log(
      `  repository experiment runs upserted: ${importedRuns}/${repositoryRuns.length}` +
        (skippedRuns > 0 ? ` (${skippedRuns} skipped)` : ""),
    );

    console.log("[import-json-stores-to-postgres] Done");
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
