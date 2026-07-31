import { Hono } from "hono";
import { logger } from "hono/logger";
import { cors } from "hono/cors";
import { createTracingRoutes } from "./infrastructure/http/tracing.controller";
import { createDashboardRoutes } from "./infrastructure/http/dashboard.controller";
import { createEvaluationRoutes } from "./infrastructure/http/evaluation.controller";
import { createNoCodePipelineRoutes } from "./infrastructure/http/nocode-pipelines.controller";
import { createDatasourceRoutes } from "./infrastructure/http/datasource.controller";
import { createInteractionIngestRoutes } from "./infrastructure/http/interaction-ingest.controller";
import { createPromptStudioRoutes } from "./infrastructure/http/prompt-studio.controller";
import { createRepositoryExperimentRoutes } from "./infrastructure/http/repository-experiments.controller";
import { createLLMJudgeIntegrationRoutes } from "./infrastructure/http/llm-judge-integrations.controller";
import { createAlertRoutes } from "./infrastructure/http/alerts.controller";
import { createRedTeamRoutes } from "./infrastructure/http/red-team.controller";
import { createPromptOptimizationRoutes } from "./infrastructure/http/prompt-optimization.controller";
import { createMonitorRoutes } from "./infrastructure/http/monitors.controller";
import { createDashboardRecordRoutes } from "./infrastructure/http/dashboard-records.controller";
import { createSimulationRoutes } from "./infrastructure/http/simulations.controller";
import { createAnnotationQueueRoutes } from "./annotation/annotation-queue.controller";
import { registerMonitorTraceListener } from "./infrastructure/monitors/monitor-trace-listener";
import {
  createAnnotationRoutes,
  createTraceAnnotationRoutes,
} from "./annotation/annotation.controller";
import { createAdaptiveMetricRoutes } from "./infrastructure/http/adaptive-metrics.controller";
import { createMetricCalibrationRoutes } from "./infrastructure/http/metric-calibration.controller";
import { createMetricFeedbackRoutes } from "./infrastructure/http/metric-feedback.controller";
import { getContainer } from "./infrastructure/container";
import { createOtlpRoutes } from "./infrastructure/otel/otlp.controller";
import { createMcpRoutes } from "./infrastructure/mcp/mcp.controller";
import { bearerAuthMiddleware } from "./infrastructure/http/auth.middleware";
import { ProjectAccessDeniedError } from "./infrastructure/persistence/project-scope";
import {
  DatabaseConnectivityError,
  isTransientDbError,
} from "./infrastructure/persistence/db-retry";

function formatHealthError(err: unknown): string {
  if (err instanceof Error) {
    if (err.message && err.message.trim().length > 0) return err.message;
    const nestedErrors = (err as Error & { errors?: unknown[] }).errors;
    if (Array.isArray(nestedErrors) && nestedErrors.length > 0) {
      const nested = nestedErrors
        .map((e) => {
          if (e instanceof Error) return e.message || e.name || "Error";
          try {
            return JSON.stringify(e);
          } catch {
            return String(e);
          }
        })
        .filter((s) => s && s !== "{}")
        .join(" | ");
      if (nested) return `${err.name}: ${nested}`;
    }
    return err.name || "Error";
  }
  try {
    const s = JSON.stringify(err);
    if (s && s !== "{}") return s;
  } catch {
    // ignore
  }
  return "Unknown error";
}

export function createApp() {
  const app = new Hono();

  app.use("*", logger());
  app.use("*", cors());
  app.onError((err, c) => {
    if (err instanceof ProjectAccessDeniedError) {
      return c.json({ error: "Forbidden" }, 403);
    }
    if (err instanceof DatabaseConnectivityError || isTransientDbError(err)) {
      return c.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Database temporarily unavailable. Please retry.",
        },
        503,
      );
    }
    return c.json(
      { error: err instanceof Error ? err.message : "Internal error" },
      500,
    );
  });

  app.get("/health", (c) => c.json({ status: "ok", service: "ai-agent-eval" }));

  const {
    useCases,
    sql,
    annotationService,
    annotationQueueService,
    llmJudgeIntegrationStore,
    observabilityMetricStore,
    monitorStore,
    dashboardRecordStore,
    alertRuleStore,
    alertHistoryStore,
    evaluateTraceMonitor,
    simulationRunner,
    traceEvalStore,
    metricFeedbackService,
    promptOptimizationStore,
    adaptiveMetricService,
    adaptiveMetricStore,
    retuneAdaptiveMetric,
    recalculateAdaptiveMetric,
    recalculationStore,
    metricCalibrationService,
    exportAdaptiveMetric,
    importAdaptiveMetric,
    connectorRepository,
  } = getContainer();

  registerMonitorTraceListener({
    monitorStore,
    ruleStore: alertRuleStore,
    historyStore: alertHistoryStore,
  });

  app.get("/health/db", async (c) => {
    if (!sql) {
      return c.json({
        status: "degraded",
        service: "ai-agent-eval",
        storageMode: "json-file",
        database: {
          configured: false,
          reachable: false,
          message: "DATABASE_URL is not set",
        },
      });
    }

    try {
      await sql`SELECT 1`;
      const [tables] = await sql<
        {
          eval_datasets: string | null;
          conversation_datasets: string | null;
          eval_projects: string | null;
          eval_dataset_project_scope: boolean;
          conversation_dataset_project_scope: boolean;
        }[]
      >`
        SELECT
          to_regclass('public.eval_datasets')         AS eval_datasets,
          to_regclass('public.conversation_datasets') AS conversation_datasets,
          to_regclass('public.eval_projects')         AS eval_projects,
          EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'eval_datasets'
              AND column_name = 'project_id'
          ) AS eval_dataset_project_scope,
          EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'conversation_datasets'
              AND column_name = 'project_id'
          ) AS conversation_dataset_project_scope
      `;

      return c.json({
        status: "ok",
        service: "ai-agent-eval",
        storageMode: "postgres",
        database: {
          configured: true,
          reachable: true,
          tables: {
            evalDatasets: Boolean(tables?.eval_datasets),
            conversationDatasets: Boolean(tables?.conversation_datasets),
            evalProjects: Boolean(tables?.eval_projects),
          },
          features: {
            evalDatasetProjectScope: Boolean(tables?.eval_dataset_project_scope),
            conversationDatasetProjectScope: Boolean(
              tables?.conversation_dataset_project_scope,
            ),
          },
        },
      });
    } catch (err) {
      return c.json(
        {
          status: "error",
          service: "ai-agent-eval",
          storageMode: "postgres",
          database: {
            configured: true,
            reachable: false,
            error: formatHealthError(err),
          },
        },
        503,
      );
    }
  });

  const auth = bearerAuthMiddleware();

  // OTLP HTTP ingest (Bearer or x-api-key)
  app.use("/v1/*", auth);
  app.route("/v1", createOtlpRoutes());

  // Dashboard — legacy HTML is public; API routes require Bearer auth
  app.use("/dashboard/api/*", auth);
  const dashboard = createDashboardRoutes(useCases, sql);
  app.route("/dashboard", dashboard);

  // Redirect root to dashboard
  app.get("/", (c) => c.redirect("/dashboard"));

  // Write API at /traces (requires Bearer auth)
  app.use("/traces/*", auth);
  app.route("/traces", createTraceAnnotationRoutes(annotationService));
  app.route("/traces", createTracingRoutes(useCases));

  // Annotation API
  app.use("/annotations/*", auth);
  app.route("/annotations", createAnnotationRoutes(annotationService));
  app.route("/annotations/queues", createAnnotationQueueRoutes(annotationQueueService));

  // Metric feedback (CLHF phase 1)
  app.use("/metrics/feedback/*", auth);
  app.route("/metrics/feedback", createMetricFeedbackRoutes(metricFeedbackService));

  app.use("/metrics/calibration/*", auth);
  app.route("/metrics/calibration", createMetricCalibrationRoutes(metricCalibrationService));

  app.use("/metrics/adaptive/*", auth);
  app.route(
    "/metrics/adaptive",
    createAdaptiveMetricRoutes(
      adaptiveMetricService,
      retuneAdaptiveMetric,
      recalculateAdaptiveMetric,
      recalculationStore,
      exportAdaptiveMetric,
      importAdaptiveMetric,
    ),
  );

  // Online interactions ingestion API
  app.use("/interactions/*", auth);
  app.route("/interactions", createInteractionIngestRoutes(sql));

  // Evaluation API
  app.use("/evaluation/*", auth);
  app.route(
    "/evaluation",
    createEvaluationRoutes(useCases, sql, observabilityMetricStore, traceEvalStore),
  );
  app.route("/evaluation", createNoCodePipelineRoutes(useCases, connectorRepository));
  app.route(
    "/evaluation/monitors",
    createMonitorRoutes({
      monitorStore,
      evaluateTraceMonitor,
    }),
  );
  app.route(
    "/evaluation/dashboards",
    createDashboardRecordRoutes({ dashboardRecordStore }),
  );
  app.route("/evaluation/simulations", createSimulationRoutes(simulationRunner));
  app.route(
    "/evaluation/llm-judge",
    createLLMJudgeIntegrationRoutes(
      llmJudgeIntegrationStore,
      observabilityMetricStore,
    ),
  );

  // MCP server — exposes runs, traces, execution trees, and metrics to AI clients
  app.use("/mcp", auth);
  app.route(
    "/mcp",
    createMcpRoutes({
      getEvaluationRun: useCases.getEvaluationRun,
      listEvaluationRuns: useCases.listEvaluationRuns,
      listEvaluationResults: useCases.listEvaluationResults,
      listEvaluationRunSummaries: useCases.listEvaluationRunSummaries,
      compareVersions: useCases.compareVersions,
      getDataset: useCases.getDataset,
      listDatasets: useCases.listDatasets,
      getTrace: useCases.getTrace,
      listTraces: useCases.listTraces,
      startEvaluationRun: useCases.startEvaluationRun,
      executeEvaluationInline: useCases.executeEvaluationInline,
    }),
  );

  // Datasource benchmark imports
  app.use("/datasource/*", auth);
  app.route("/datasource", createDatasourceRoutes(useCases));

  // Prompt Studio API
  app.use("/prompt-studio/*", auth);
  app.route("/prompt-studio", createPromptStudioRoutes(useCases));

  // Repository-scoped experiment definitions and suite registries
  app.use("/repositories/*", auth);
  app.route("/repositories", createRepositoryExperimentRoutes());

  // Project-scoped alert rule configuration. Delivery channels are added later.
  app.use("/alerts/*", auth);
  app.route("/alerts", createAlertRoutes(
    observabilityMetricStore,
    alertRuleStore,
    alertHistoryStore,
  ));

  app.route(
    "/evaluation/red-team",
    createRedTeamRoutes({
      listRedTeamScenarios: useCases.listRedTeamScenarios,
      executeRedTeamInline: useCases.executeRedTeamInline,
      listRedTeamRuns: useCases.listRedTeamRuns,
      getRedTeamRun: useCases.getRedTeamRun,
      createRedTeamRun: useCases.createRedTeamRun,
      startRedTeamScenario: useCases.startRedTeamScenario,
      appendRedTeamTurn: useCases.appendRedTeamTurn,
      finalizeRedTeamRun: useCases.finalizeRedTeamRun,
      synthesizeRedTeamScenarios: useCases.synthesizeRedTeamScenarios,
      getRedTeamTestBank: useCases.getRedTeamTestBank,
      listRedTeamTestBanks: useCases.listRedTeamTestBanks,
    }),
  );

  app.route(
    "/evaluation/prompt-optimizations",
    createPromptOptimizationRoutes({
      store: promptOptimizationStore,
      getDataset: useCases.getDataset,
      llmJudgeIntegrationStore,
      pushPrompt: useCases.pushPrompt,
    }),
  );

  return app;
}
