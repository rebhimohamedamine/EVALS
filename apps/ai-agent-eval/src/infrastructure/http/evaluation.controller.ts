<<<<<<< HEAD
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { CreateDatasetUseCase } from '../../application/use-cases/create-dataset.use-case';
import type { UploadExamplesUseCase } from '../../application/use-cases/upload-examples.use-case';
import type { ListDatasetsUseCase } from '../../application/use-cases/list-datasets.use-case';
import type { GetDatasetUseCase } from '../../application/use-cases/get-dataset.use-case';
import type { StartEvaluationRunUseCase } from '../../application/use-cases/start-evaluation-run.use-case';
import type { ExecuteEvaluationRunUseCase } from '../../application/use-cases/execute-evaluation-run.use-case';
import type { GetEvaluationRunUseCase } from '../../application/use-cases/get-evaluation-run.use-case';
import type { ListEvaluationRunsUseCase } from '../../application/use-cases/list-evaluation-runs.use-case';
import type { ListEvaluationResultsUseCase } from '../../application/use-cases/list-evaluation-results.use-case';
import type { DatasetId, EvaluationRunId } from '../../domain/evaluation';
import { DatasetNotFoundError, EvaluationRunNotFoundError } from '../../application/evaluation-errors';
import type { CreateDatasetFromTracesUseCase } from '../../application/use-cases/create-dataset-from-traces.use-case';
import type { EvaluateTracesDirectlyUseCase } from '../../application/use-cases/evaluate-traces-directly.use-case';
import { saveTraceEval, loadTraceEval } from '../persistence/trace-eval.store';
=======
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type postgres from "postgres";
import type { CreateDatasetUseCase } from "../../application/use-cases/create-dataset.use-case";
import type { UploadExamplesUseCase } from "../../application/use-cases/upload-examples.use-case";
import type { ListDatasetsUseCase } from "../../application/use-cases/list-datasets.use-case";
import type { GetDatasetUseCase } from "../../application/use-cases/get-dataset.use-case";
import type { StartEvaluationRunUseCase } from "../../application/use-cases/start-evaluation-run.use-case";
import type { ExecuteEvaluationRunUseCase } from "../../application/use-cases/execute-evaluation-run.use-case";
import type { GetEvaluationRunUseCase } from "../../application/use-cases/get-evaluation-run.use-case";
import type { ListEvaluationRunsUseCase } from "../../application/use-cases/list-evaluation-runs.use-case";
import type { ListEvaluationResultsUseCase } from "../../application/use-cases/list-evaluation-results.use-case";
import type { DatasetId, EvaluationRunId } from "../../domain/evaluation";
import {
  DatasetNotFoundError,
  EvaluationRunNotFoundError,
} from "../../application/evaluation-errors";
import type { CreateDatasetFromTracesUseCase } from "../../application/use-cases/create-dataset-from-traces.use-case";
import type { EvaluateTracesDirectlyUseCase } from "../../application/use-cases/evaluate-traces-directly.use-case";
import { saveTraceEval, loadTraceEval } from "../persistence/trace-eval.store";
import { getRubric } from "../../rubrics";
import type { InteractionEnv, InteractionId } from "../../domain/interaction";
>>>>>>> origin/standalone-evals

// ─── Schemas ──────────────────────────────────────────────────────────────────

const createDatasetSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
});

const exampleSchema = z.object({
  input: z.string().min(1),
  context: z.string().optional(),
  goldenOutput: z.string().min(1),
  metadata: z.record(z.string(), z.string()).optional(),
});

const uploadExamplesSchema = z.object({
  examples: z.array(exampleSchema).min(1),
});

<<<<<<< HEAD
const sqlMetricSchema = z.enum(['sql_exact_match', 'sql_normalized_match', 'sql_syntax_valid', 'sql_columns_match']);
const chartMetricSchema = z.enum(['chart_svg_valid', 'chart_type_match', 'chart_svg_similarity', 'chart_data_present']);
const toolMetricSchema = z.enum(['tool_called', 'tool_args_exact', 'tool_args_similarity', 'tool_sequence_correct']);
const overallMetricSchema = z.enum(['exact_match', 'string_similarity', 'pass_fail', 'json_exact_match', 'contains_match']);
=======
const sqlMetricSchema = z.enum([
  "sql_exact_match",
  "sql_normalized_match",
  "sql_syntax_valid",
  "sql_columns_match",
]);
const chartMetricSchema = z.enum([
  "chart_svg_valid",
  "chart_type_match",
  "chart_svg_similarity",
  "chart_data_present",
]);
const toolMetricSchema = z.enum([
  "tool_called",
  "tool_args_exact",
  "tool_args_similarity",
  "tool_sequence_correct",
]);
const overallMetricSchema = z.enum([
  "exact_match",
  "string_similarity",
  "pass_fail",
  "json_exact_match",
  "contains_match",
]);
>>>>>>> origin/standalone-evals

const fromTracesExampleSchema = z.object({
  traceId: z.string().min(1),
  goldenOutput: z.string().min(1),
  metadata: z.record(z.string(), z.string()).optional(),
});

const evaluateTracesDirectlySchema = z.object({
  items: z.array(z.object({
    traceId: z.string().min(1),
    goldenOutput: z.string().optional(),
    goldenSql:    z.string().optional(),
    goldenChart:  z.string().optional(),
    goldenTool:   z.string().optional(),
  })).min(1),
  metrics: z
    .object({
      sql:     z.array(sqlMetricSchema).optional().default([]),
      chart:   z.array(chartMetricSchema).optional().default([]),
      tool:    z.array(toolMetricSchema).optional().default([]),
      overall: z.array(overallMetricSchema).optional().default([]),
    })
    .optional()
    .default({ sql: [], chart: [], tool: [], overall: ["string_similarity"] }),
});

const createDatasetFromTracesSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  examples: z.array(fromTracesExampleSchema).min(1),
});

const startRunSchema = z.object({
  datasetId: z.string().min(1),
  agentVersion: z.string().min(1),
  agentUrl: z.string().url(),
  metrics: z
    .object({
<<<<<<< HEAD
      sql:     z.array(sqlMetricSchema).optional().default([]),
      chart:   z.array(chartMetricSchema).optional().default([]),
      tool:    z.array(toolMetricSchema).optional().default([]),
      overall: z.array(overallMetricSchema).optional().default(['exact_match', 'string_similarity']),
    })
    .optional()
    .default({ sql: [], chart: [], tool: [], overall: ['exact_match', 'string_similarity'] }),
=======
      sql: z.array(sqlMetricSchema).optional().default([]),
      chart: z.array(chartMetricSchema).optional().default([]),
      tool: z.array(toolMetricSchema).optional().default([]),
      overall: z
        .array(overallMetricSchema)
        .optional()
        .default(["exact_match", "string_similarity"]),
    })
    .optional()
    .default({
      sql: [],
      chart: [],
      tool: [],
      overall: ["exact_match", "string_similarity"],
    }),
>>>>>>> origin/standalone-evals
});

// ─── Controller factory ───────────────────────────────────────────────────────

type EvalUseCases = {
  createDatasetFromTraces: CreateDatasetFromTracesUseCase;
  evaluateTracesDirectly: EvaluateTracesDirectlyUseCase;
  createDataset: CreateDatasetUseCase;
  uploadExamples: UploadExamplesUseCase;
  listDatasets: ListDatasetsUseCase;
  getDataset: GetDatasetUseCase;
  startEvaluationRun: StartEvaluationRunUseCase;
  executeEvaluationRun: ExecuteEvaluationRunUseCase;
  getEvaluationRun: GetEvaluationRunUseCase;
  listEvaluationRuns: ListEvaluationRunsUseCase;
  listEvaluationResults: ListEvaluationResultsUseCase;
};

function parseNumber(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function createEvaluationRoutes(
  useCases: EvalUseCases,
  sql: postgres.Sql | undefined,
) {
  const app = new Hono();

  // ── Datasets ──────────────────────────────────────────────────────────────

  // ── Direct trace evaluation ───────────────────────────────────────────────

<<<<<<< HEAD
  app.post('/evaluate-traces', zValidator('json', evaluateTracesDirectlySchema), async (c) => {
    const body = c.req.valid('json');
    const apiKey = process.env['DASHBOARD_API_KEY'] ?? 'local-dev';
    try {
      const result = await useCases.evaluateTracesDirectly.execute({
        apiKey,
        items: body.items,
        metrics: body.metrics,
      });
      // Persist each result for later retrieval
      await Promise.all(
        result.results.map((r) =>
          saveTraceEval({
            traceId: r.traceId,
            savedAt: new Date().toISOString(),
            metrics: r.metrics,
            score: r.score,
            passed: r.passed,
            agentOutput: r.agentOutput,
            goldenOutput: r.goldenOutput,
            inputPreview: r.inputPreview,
            error: r.error,
          }).catch(() => { /* non-fatal */ }),
        ),
      );
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Internal error' }, 500);
    }
  });
=======
  app.post(
    "/evaluate-traces",
    zValidator("json", evaluateTracesDirectlySchema),
    async (c) => {
      const body = c.req.valid("json");
      const apiKey = process.env["DASHBOARD_API_KEY"] ?? "local-dev";
      try {
        const result = await useCases.evaluateTracesDirectly.execute({
          apiKey,
          items: body.items,
          metrics: body.metrics,
        });
        // Persist each result for later retrieval
        await Promise.all(
          result.results.map((r) =>
            saveTraceEval({
              traceId: r.traceId,
              savedAt: new Date().toISOString(),
              metrics: r.metrics,
              score: r.score,
              passed: r.passed,
              agentOutput: r.agentOutput,
              goldenOutput: r.goldenOutput,
              inputPreview: r.inputPreview,
              error: r.error,
            }).catch(() => {
              /* non-fatal */
            }),
          ),
        );
        return c.json(result);
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : "Internal error" },
          500,
        );
      }
    },
  );
>>>>>>> origin/standalone-evals

  app.get("/traces/:traceId/eval", async (c) => {
    const traceId = c.req.param("traceId");
    const saved = await loadTraceEval(traceId);
    if (!saved) return c.json({ result: null });
    return c.json({ result: saved });
  });

  // ── LLM judge views ──────────────────────────────────────────────────────────

  const llmJudge = new Hono();

  llmJudge.get("/interactions", async (c) => {
    if (!sql) {
      return c.json(
        { error: "DATABASE_URL is not configured for evals service" },
        500,
      );
    }

    const qp = c.req.query();
    const sortBy =
      (qp["sort_by"] as
        | "created_at"
        | "overall_score"
        | "overall_confidence"
        | undefined) ?? "created_at";
    const sortDir = (qp["sort_dir"] as "asc" | "desc" | undefined) ?? "desc";

    const metricThreshold = parseNumber(qp["metric_threshold"]);
    const metricOp =
      (qp["metric_op"] as "lt" | "lte" | "gt" | "gte" | "eq" | undefined) ??
      undefined;

    const rows = await sql<
      {
        interaction_id: string;
        eval_id: string;
        task_type: string;
        env: string;
        app: string;
        agent_name: string;
        agent_version: string;
        model_name: string;
        model_version: string | null;
        judge_model: string | null;
        created_at: Date;
        overall_score: number;
        overall_confidence: number | null;
      }[]
    >`
      SELECT
        MIN(e.id)      AS eval_id,
        e.interaction_id,
        i.task_type,
        i.env,
        i.app,
        i.agent_name,
        i.agent_version,
        i.model_name,
        i.model_version,
        MAX(e.judge_model)                       AS judge_model,
        MAX(e.created_at)                        AS created_at,
        AVG(e.score)                             AS overall_score,
        MAX(
          CASE
            WHEN (e.details->>'overall_confidence') IS NULL
            THEN NULL
            ELSE (e.details->>'overall_confidence')::double precision
          END
        )                                        AS overall_confidence
      FROM interaction_evals e
      JOIN interactions i ON i.id = e.interaction_id
      WHERE (${qp["task_type"] ?? null}::text IS NULL OR i.task_type = ${
        qp["task_type"] ?? null
      })
        AND (${qp["env"] ?? null}::text IS NULL OR i.env = ${qp["env"] ?? null})
        AND (${qp["app"] ?? null}::text IS NULL OR i.app = ${qp["app"] ?? null})
        AND (${qp["agent"] ?? null}::text IS NULL OR i.agent_name = ${
          qp["agent"] ?? null
        })
        AND (${qp["model"] ?? null}::text IS NULL OR i.model_name = ${
          qp["model"] ?? null
        })
        AND (${
          qp["judge_model"] ?? null
        }::text IS NULL OR e.judge_model = ${qp["judge_model"] ?? null})
        AND (${qp["metric_name"] ?? null}::text IS NULL OR e.metric_name ILIKE ${
          qp["metric_name"]
            ? `%${qp["metric_name"]}%`
            : (null as unknown as string)
        })
        AND (${metricThreshold ?? null}::double precision IS NULL OR ${
          metricOp === "lt"
            ? sql`e.score < ${metricThreshold}`
            : metricOp === "lte"
              ? sql`e.score <= ${metricThreshold}`
              : metricOp === "gt"
                ? sql`e.score > ${metricThreshold}`
                : metricOp === "gte"
                  ? sql`e.score >= ${metricThreshold}`
                  : metricOp === "eq"
                    ? sql`e.score = ${metricThreshold}`
                    : sql`TRUE`
        })
        AND (${qp["from"] ?? null}::timestamptz IS NULL OR e.created_at >= ${
          qp["from"] ?? null
        }::timestamptz)
        AND (${qp["to"] ?? null}::timestamptz IS NULL OR e.created_at <= ${
          qp["to"] ?? null
        }::timestamptz)
      GROUP BY
        e.interaction_id,
        i.task_type,
        i.env,
        i.app,
        i.agent_name,
        i.agent_version,
        i.model_name,
        i.model_version
      ORDER BY ${
        sortBy === "overall_score"
          ? sql`overall_score`
          : sortBy === "overall_confidence"
            ? sql`overall_confidence`
            : sql`created_at`
      } ${sql.unsafe(sortDir === "asc" ? "ASC" : "DESC")}
      LIMIT 500
    `;

    return c.json({
      rows: rows.map((row) => ({
        id: row.eval_id,
        interactionId: row.interaction_id,
        createdAt: row.created_at.toISOString(),
        taskType: row.task_type,
        env: row.env,
        app: row.app,
        agentName: row.agent_name,
        agentVersion: row.agent_version,
        modelName: row.model_name,
        modelVersion: row.model_version,
        judgeModel: row.judge_model ?? "",
        overallScore: row.overall_score,
        overallConfidence: row.overall_confidence,
      })),
    });
  });

  llmJudge.get("/interactions/:interactionId", async (c) => {
    if (!sql) {
      return c.json(
        { error: "DATABASE_URL is not configured for evals service" },
        500,
      );
    }

    const interactionId = c.req.param("interactionId");

    const rows = await sql<
      {
        interaction_id: string;
        task_type: string;
        env: string;
        app: string;
        agent_name: string;
        agent_version: string;
        model_name: string;
        model_version: string | null;
        payload: unknown;
        rubric_id: string;
        rubric_version: string;
        judge_model: string | null;
        metric_name: string;
        score: number;
        label: string | null;
        reason: string | null;
        details: Record<string, unknown>;
        created_at: Date;
      }[]
    >`
      SELECT
        e.interaction_id,
        i.task_type,
        i.env,
        i.app,
        i.agent_name,
        i.agent_version,
        i.model_name,
        i.model_version,
        i.payload,
        e.rubric_id,
        e.rubric_version,
        e.judge_model,
        e.metric_name,
        e.score,
        e.label,
        e.reason,
        e.details,
        e.created_at
      FROM interaction_evals e
      JOIN interactions i ON i.id = e.interaction_id
      WHERE e.interaction_id = ${interactionId}
      ORDER BY e.metric_name ASC
    `;

    if (!rows.length) {
      return c.json({ detail: null }, 404);
    }

    const first = rows[0];
    const rubric = getRubric(first.task_type);

    let systemPrompt = "";
    let userPrompt = "";

    if (rubric) {
      const prompt = rubric.buildPrompt({
        id: first.interaction_id as InteractionId,
        timestamp: first.created_at,
        tenantId: null,
        app: first.app,
        env: first.env as InteractionEnv,
        agentName: first.agent_name,
        agentVersion: first.agent_version,
        modelName: first.model_name,
        modelVersion: first.model_version,
        sessionId: null,
        turnIndex: null,
        taskType: first.task_type,
        payload: first.payload,
      });
      systemPrompt = prompt.system;
      userPrompt = prompt.user;
    }

    let overallConfidence: number | null = null;
    const metrics = rows.map((row) => {
      const details = row.details ?? {};
      const conf =
        typeof (details as { overall_confidence?: unknown })
          .overall_confidence === "number"
          ? (details as { overall_confidence: number }).overall_confidence
          : null;
      if (conf !== null) {
        overallConfidence =
          overallConfidence === null ? conf : Math.max(overallConfidence, conf);
      }
      return {
        metricName: row.metric_name,
        score: row.score,
        label: row.label,
        reason: row.reason,
        details,
      };
    });

    return c.json({
      detail: {
        interactionId: first.interaction_id,
        createdAt: first.created_at.toISOString(),
        taskType: first.task_type,
        env: first.env,
        app: first.app,
        agentName: first.agent_name,
        agentVersion: first.agent_version,
        modelName: first.model_name,
        modelVersion: first.model_version,
        rubricId: rubric?.id ?? first.rubric_id,
        rubricVersion: rubric?.version ?? first.rubric_version,
        judgeModel: first.judge_model ?? "",
        systemPrompt,
        userPrompt,
        metrics,
        overallConfidence,
        rawResponse: null,
      },
    });
  });

  llmJudge.post(
    "/evaluations/bulk-delete",
    zValidator(
      "json",
      z.object({
        ids: z.array(z.string().min(1)).min(1),
      }),
    ),
    async (c) => {
      if (!sql) {
        return c.json(
          { error: "DATABASE_URL is not configured for evals service" },
          500,
        );
      }
      const body = c.req.valid("json");
      const ids = body.ids;
      const result = await sql<[{ deleted: number }]>`
        WITH targets AS (
          SELECT DISTINCT interaction_id
          FROM interaction_evals
          WHERE id = ANY(${ids})
        ),
        deleted AS (
          DELETE FROM interaction_evals
          WHERE interaction_id IN (SELECT interaction_id FROM targets)
          RETURNING 1
        )
        SELECT COUNT(*)::int AS deleted FROM deleted
      `;
      return c.json({ deleted: result[0]?.deleted ?? 0 });
    },
  );

  app.route("/llm-judge", llmJudge);

  // ── From-traces dataset ───────────────────────────────────────────────────

<<<<<<< HEAD
  app.post('/datasets/from-traces', zValidator('json', createDatasetFromTracesSchema), async (c) => {
    const body = c.req.valid('json');
    const apiKey = process.env['DASHBOARD_API_KEY'] ?? 'local-dev';
    try {
      const result = await useCases.createDatasetFromTraces.execute({
        name: body.name,
        description: body.description,
        apiKey,
        examples: body.examples,
      });
      return c.json({ dataset: result.dataset, exampleCount: result.examples.length }, 201);
    } catch (err) {
      if (err instanceof DatasetNotFoundError) return c.json({ error: err.message }, 404);
      return c.json({ error: err instanceof Error ? err.message : 'Internal error' }, 500);
    }
  });
=======
  app.post(
    "/datasets/from-traces",
    zValidator("json", createDatasetFromTracesSchema),
    async (c) => {
      const body = c.req.valid("json");
      const apiKey = process.env["DASHBOARD_API_KEY"] ?? "local-dev";
      try {
        const result = await useCases.createDatasetFromTraces.execute({
          name: body.name,
          description: body.description,
          apiKey,
          examples: body.examples,
        });
        return c.json(
          { dataset: result.dataset, exampleCount: result.examples.length },
          201,
        );
      } catch (err) {
        if (err instanceof DatasetNotFoundError)
          return c.json({ error: err.message }, 404);
        return c.json(
          { error: err instanceof Error ? err.message : "Internal error" },
          500,
        );
      }
    },
  );
>>>>>>> origin/standalone-evals

  app.post("/datasets", zValidator("json", createDatasetSchema), async (c) => {
    const body = c.req.valid("json");
    const dataset = await useCases.createDataset.execute(body);
    return c.json(dataset, 201);
  });

  app.get("/datasets", async (c) => {
    const datasets = await useCases.listDatasets.execute();
    return c.json({ datasets });
  });

  app.get("/datasets/:datasetId", async (c) => {
    const id = c.req.param("datasetId") as DatasetId;
    try {
      const result = await useCases.getDataset.execute(id);
      return c.json(result);
    } catch (err) {
      if (err instanceof DatasetNotFoundError) return c.json({ error: err.message }, 404);
      throw err;
    }
  });

<<<<<<< HEAD
  app.post('/datasets/:datasetId/examples', zValidator('json', uploadExamplesSchema), async (c) => {
    const id = c.req.param('datasetId') as DatasetId;
    const body = c.req.valid('json');
    try {
      const examples = await useCases.uploadExamples.execute({ datasetId: id, examples: body.examples });
      return c.json({ count: examples.length, examples }, 201);
    } catch (err) {
      if (err instanceof DatasetNotFoundError) return c.json({ error: err.message }, 404);
      throw err;
    }
  });
=======
  app.post(
    "/datasets/:datasetId/examples",
    zValidator("json", uploadExamplesSchema),
    async (c) => {
      const id = c.req.param("datasetId") as DatasetId;
      const body = c.req.valid("json");
      try {
        const examples = await useCases.uploadExamples.execute({
          datasetId: id,
          examples: body.examples,
        });
        return c.json({ count: examples.length, examples }, 201);
      } catch (err) {
        if (err instanceof DatasetNotFoundError)
          return c.json({ error: err.message }, 404);
        throw err;
      }
    },
  );
>>>>>>> origin/standalone-evals

  // ── Evaluation Runs ───────────────────────────────────────────────────────

  app.get("/runs", async (c) => {
    const datasetId = c.req.query("datasetId");
    const runs = await useCases.listEvaluationRuns.execute(datasetId);
    return c.json({ runs });
  });

  app.post("/runs", zValidator("json", startRunSchema), async (c) => {
    const body = c.req.valid("json");
    try {
      const run = await useCases.startEvaluationRun.execute({
        datasetId: body.datasetId as DatasetId,
        agentVersion: body.agentVersion,
        agentUrl: body.agentUrl,
        metrics: body.metrics,
      });
      return c.json(run, 201);
    } catch (err) {
      if (err instanceof DatasetNotFoundError) return c.json({ error: err.message }, 404);
      throw err;
    }
  });

  app.post("/runs/:runId/execute", async (c) => {
    const runId = c.req.param("runId") as EvaluationRunId;
    try {
      // fire-and-forget so the response returns immediately
      const result = await useCases.executeEvaluationRun.execute(runId);
      return c.json(result);
    } catch (err) {
      if (err instanceof EvaluationRunNotFoundError) return c.json({ error: err.message }, 404);
      throw err;
    }
  });

  app.get("/runs/:runId", async (c) => {
    const runId = c.req.param("runId") as EvaluationRunId;
    try {
      const run = await useCases.getEvaluationRun.execute(runId);
      return c.json(run);
    } catch (err) {
      if (err instanceof EvaluationRunNotFoundError) return c.json({ error: err.message }, 404);
      throw err;
    }
  });

  // ── Results ───────────────────────────────────────────────────────────────

  app.get("/runs/:runId/results", async (c) => {
    const runId = c.req.param("runId") as EvaluationRunId;
    try {
      const results = await useCases.listEvaluationResults.execute(runId);
      return c.json({ results });
    } catch (err) {
      if (err instanceof EvaluationRunNotFoundError) return c.json({ error: err.message }, 404);
      throw err;
    }
  });

  return app;
}
