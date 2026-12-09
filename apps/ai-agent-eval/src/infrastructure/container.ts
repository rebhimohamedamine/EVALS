import postgres from "postgres";
import { createTraceRepository } from "./clickhouse/create-trace-repository";
import { resolveStorageBackend } from "./clickhouse/storage-backend";
import { PostgresDatasetRepository } from "./persistence/postgres-dataset.repository";
import { PostgresEvaluationRepository } from "./persistence/postgres-evaluation.repository";
import { PostgresConversationDatasetRepository } from "./persistence/postgres-conversation-dataset.repository";
import { PostgresConversationEvalRepository } from "./persistence/postgres-conversation-eval.repository";
import { PostgresPromptRepository } from "./persistence/postgres-prompt.repository";
import { AnnotationStore } from "./persistence/annotation.store";
import { UserStore } from "./persistence/user.store";
import { SessionStore } from "./persistence/session.store";
import { ApiKeyStore } from "./persistence/api-key.store";
import { ProjectMemberStore } from "./persistence/project-member.store";
import { OrganizationStore } from "./persistence/organization.store";
import { OrganizationMemberStore } from "./persistence/organization-member.store";
import { EvalProjectOrgStore } from "./persistence/eval-project-org.store";
import { AuthService } from "../application/auth.service";
import { PromptOptimizationStore } from "../application/prompt-optimization-store";
import { ConnectorAgentExecutorAdapter } from "./adapters/connector-agent-executor.adapter";
import {
  createLLMJudgeClient,
  isLLMJudgeClientConfigured,
} from "./adapters/llm-judge-client.adapter";
import {
  CreateTraceUseCase,
  AddStepUseCase,
  CompleteTraceUseCase,
  FailTraceUseCase,
  GetTraceUseCase,
  ListTracesUseCase,
  CreateDatasetUseCase,
  UpdateDatasetSourceMetadataUseCase,
  UploadExamplesUseCase,
  ListDatasetsUseCase,
  GetDatasetUseCase,
  ListDatasetVersionsUseCase,
  SetCurrentDatasetVersionUseCase,
  StartEvaluationRunUseCase,
  AssessDatasetQualityUseCase,
  ExecuteEvaluationRunUseCase,
  RerunEvaluationCasesUseCase,
  GetEvaluationRunUseCase,
  ListEvaluationRunsUseCase,
  ListEvaluationRunSummariesUseCase,
  ListEvaluationResultsUseCase,
  CreateDatasetFromTracesUseCase,
  AddRunCasesToDatasetUseCase,
  EvaluateTracesDirectlyUseCase,
  ExecuteEvaluationInlineUseCase,
  CompareVersionsUseCase,
  CreateConversationDatasetUseCase,
  UploadConversationExamplesUseCase,
  ListConversationDatasetsUseCase,
  GetConversationDatasetUseCase,
  ListConversationDatasetVersionsUseCase,
  SetCurrentConversationDatasetVersionUseCase,
  StartConversationEvalRunUseCase,
  ExecuteConversationEvalInlineUseCase,
  GetConversationEvalRunUseCase,
  ListConversationEvalRunsUseCase,
  ListConversationEvalRunSummariesUseCase,
  ListConversationEvalResultsUseCase,
  CompareConversationVersionsUseCase,
  PushPromptUseCase,
  PullPromptUseCase,
  ListPromptVersionsUseCase,
  ExecuteRedTeamInlineUseCase,
  ListRedTeamScenariosUseCase,
  AppendRedTeamTurnUseCase,
  CreateRedTeamRunUseCase,
  FinalizeRedTeamRunUseCase,
  GetRedTeamRunUseCase,
  ListRedTeamRunsUseCase,
  StartRedTeamScenarioUseCase,
  SynthesizeRedTeamScenariosUseCase,
  GetRedTeamTestBankUseCase,
  ListRedTeamTestBanksUseCase,
} from "../application";
import { AnnotationService } from "../annotation/annotation.service";
import { NoCodePipelineRepository } from "./persistence/nocode-pipeline.repository";
import { LLMJudgeIntegrationStore } from "./persistence/llm-judge-integration.store";
import { ObservabilityMetricStore } from "./persistence/observability-metric.store";
import { MonitorStore } from "./persistence/monitor.store";
import { DashboardRecordStore } from "./persistence/dashboard-record.store";
import { AlertRuleStore } from "./persistence/alert-rule.store";
import { DiagnosticStore } from "./persistence/diagnostic.store";
import { RunDiagnosticScanUseCase } from "../application/use-cases/run-diagnostic-scan.use-case";
import { AlertHistoryStore } from "./persistence/alert-history.store";
import { createAlertWindowMetricsQuery } from "./alerts/create-alert-window-metrics-query";
import { AnnotationQueueStore } from "./persistence/annotation-queue.store";
import { TraceEvalStore } from "./persistence/trace-eval.store";
import { MetricFeedbackStore } from "./persistence/metric-feedback.store";
import { MetricFeedbackService } from "../application/metric-feedback.service";
import { AdaptiveMetricStore } from "./persistence/adaptive-metric.store";
import { AdaptiveMetricService } from "../application/adaptive-metric.service";
import { RetuneAdaptiveMetricUseCase } from "../application/use-cases/retune-adaptive-metric.use-case";
import { RecalculateAdaptiveMetricUseCase } from "../application/use-cases/recalculate-adaptive-metric.use-case";
import { MetricCalibrationService } from "../application/metric-calibration.service";
import {
  ExportAdaptiveMetricUseCase,
  ImportAdaptiveMetricUseCase,
} from "../application/use-cases/export-import-adaptive-metric.use-case";
import { MetricRecalculationStore } from "./persistence/metric-recalculation.store";
import { configureRepositoryExperimentRunStore } from "./persistence/postgres-repository-experiment-run.store";
import { MonitorEvalResultStore } from "./persistence/monitor-eval-result.store";
import { RedTeamRunStore } from "../application/red-team-run-store";
import { TestBankStore } from "../application/red-team-test-bank-store";
import { EvaluateTraceMonitorUseCase } from "../application/use-cases/evaluate-trace-monitor.use-case";
import { SimulationRunner } from "../application/simulation/simulation-runner";
import { AnnotationQueueService } from "../annotation/annotation-queue.service";
import { getClickHouseClient } from "./clickhouse/client";
import { CaseMetricScorer } from "../application/case-metric-scorer";
import { BirdMetricScorer } from "../application/bird-metric-scorer";
import { CompositeSqlExecutor } from "./sql/composite-sql-executor.adapter";
import { BirdDatasourceResolver } from "./sql/bird-datasource-resolver.adapter";

// ─── Wire once, reuse everywhere ─────────────────────────────────────────────

let container: ReturnType<typeof buildContainer> | undefined;

function buildContainer() {
  const databaseUrl = process.env["DATABASE_URL"]?.trim();
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is required — the JSON-file storage fallback was removed; " +
        "the app runs against Postgres (config) and ClickHouse (trace telemetry).",
    );
  }

  const storageBackend = resolveStorageBackend();
  // Default 10: overview/dashboard fan-out saturates max:3 and queues on the client.
  // Override down (e.g. DB_POOL_MAX=3) on tight hosted Postgres free tiers.
  const parsedPoolMax = Number(process.env["DB_POOL_MAX"] ?? 10);
  const dbPoolMax =
    Number.isFinite(parsedPoolMax) && parsedPoolMax > 0
      ? Math.min(Math.floor(parsedPoolMax), 50)
      : 10;
  const dbIdleTimeoutSeconds = Number(
    process.env["DB_IDLE_TIMEOUT_SECONDS"] ?? 300,
  );
  const dbConnectTimeoutSeconds = Number(
    process.env["DB_CONNECT_TIMEOUT_SECONDS"] ?? 10,
  );
  const dbMaxLifetimeSeconds = Number(
    process.env["DB_MAX_LIFETIME_SECONDS"] ?? 7200,
  );
  const dbKeepAliveSeconds = Number(
    process.env["DB_KEEP_ALIVE_SECONDS"] ?? 60,
  );
  const dbPrepareStatements =
    (process.env["DB_PREPARE_STATEMENTS"] ?? "false").toLowerCase() === "true";

  const sql = postgres(databaseUrl, {
    max: dbPoolMax,
    // Fail fast on connection attempts rather than queuing for a broken socket.
    connect_timeout: dbConnectTimeoutSeconds,
    // Keep idle sockets around long enough to reduce reconnect churn.
    idle_timeout: dbIdleTimeoutSeconds,
    // Keep connections alive to reduce abrupt closes through proxies/NAT.
    keep_alive: dbKeepAliveSeconds,
    // Recycle connections periodically to avoid stale sockets.
    max_lifetime: dbMaxLifetimeSeconds,
    // Disable prepared statements by default to avoid PgBouncer transaction-pool issues.
    prepare: dbPrepareStatements,
    // Exponential reconnect backoff for transient network failures.
    backoff: (attempt) => Math.min(2000, 100 * 2 ** attempt),
  });

  const traceRepository = createTraceRepository({
    sql,
    storageBackend,
  });

  const datasetRepository = new PostgresDatasetRepository(sql);
  const evaluationRepository = new PostgresEvaluationRepository(sql);
  const conversationDatasetRepository = new PostgresConversationDatasetRepository(sql);
  const conversationEvaluationRepository = new PostgresConversationEvalRepository(sql);
  const promptRepository = new PostgresPromptRepository(sql);

  const annotationStore = new AnnotationStore(sql);
  const annotationService = new AnnotationService(
    annotationStore,
    traceRepository,
  );

  const userStore = new UserStore(sql);
  const sessionStore = new SessionStore(sql);
  const apiKeyStore = new ApiKeyStore(sql);
  const projectMemberStore = new ProjectMemberStore(sql);
  const organizationStore = new OrganizationStore(sql);
  const organizationMemberStore = new OrganizationMemberStore(sql);
  const evalProjectOrgStore = new EvalProjectOrgStore(sql);
  const authService = new AuthService(
    userStore,
    sessionStore,
    apiKeyStore,
    projectMemberStore,
    organizationStore,
    organizationMemberStore,
    evalProjectOrgStore,
  );

  const connectorRepository = new NoCodePipelineRepository(sql);
  const agentExecutor = new ConnectorAgentExecutorAdapter(connectorRepository);
  const llmJudgeClient = isLLMJudgeClientConfigured()
    ? createLLMJudgeClient()
    : undefined;
  const sqlExecutor = new CompositeSqlExecutor();
  const birdMetricScorer = new BirdMetricScorer(
    sqlExecutor,
    new BirdDatasourceResolver(),
  );
  const caseMetricScorer = new CaseMetricScorer(
    llmJudgeClient,
    sqlExecutor,
    birdMetricScorer,
  );
  const llmJudgeIntegrationStore = new LLMJudgeIntegrationStore(sql);
  const observabilityMetricStore = new ObservabilityMetricStore(sql);
  const monitorStore = new MonitorStore(sql);
  const dashboardRecordStore = new DashboardRecordStore(sql);
  const alertRuleStore = new AlertRuleStore(sql);
  const alertHistoryStore = new AlertHistoryStore(sql);
  const diagnosticStore = new DiagnosticStore(sql);
  const alertWindowQuery = createAlertWindowMetricsQuery({
    sql,
    storageBackend,
  });
  const annotationQueueStore = new AnnotationQueueStore(sql);
  const annotationQueueService = new AnnotationQueueService(annotationQueueStore);
  const traceEvalStore = new TraceEvalStore(sql);
  const metricFeedbackStore = new MetricFeedbackStore(sql);
  const adaptiveMetricStore = new AdaptiveMetricStore(sql);
  const adaptiveMetricService = new AdaptiveMetricService(adaptiveMetricStore);
  const metricFeedbackService = new MetricFeedbackService(
    metricFeedbackStore,
    adaptiveMetricService,
  );
  const retuneAdaptiveMetric = new RetuneAdaptiveMetricUseCase(
    metricFeedbackService,
    adaptiveMetricService,
  );
  const recalculationStore = new MetricRecalculationStore(sql);
  const getTraceUseCase = new GetTraceUseCase(traceRepository);
  const listTracesUseCase = new ListTracesUseCase(traceRepository);
  const runDiagnosticScan = new RunDiagnosticScanUseCase(
    diagnosticStore,
    listTracesUseCase,
    getTraceUseCase,
    llmJudgeIntegrationStore,
  );
  const recalculateAdaptiveMetric = new RecalculateAdaptiveMetricUseCase(
    metricFeedbackService,
    adaptiveMetricService,
    adaptiveMetricStore,
    observabilityMetricStore,
    recalculationStore,
    getTraceUseCase,
    listTracesUseCase,
    llmJudgeIntegrationStore,
  );
  const metricCalibrationService = new MetricCalibrationService(
    metricFeedbackService,
    adaptiveMetricService,
    recalculationStore,
  );
  const exportAdaptiveMetric = new ExportAdaptiveMetricUseCase(adaptiveMetricService);
  const importAdaptiveMetric = new ImportAdaptiveMetricUseCase(adaptiveMetricService);
  const redTeamRunStore = new RedTeamRunStore(sql);
  const promptOptimizationStore = new PromptOptimizationStore(sql);
  const testBankStore = new TestBankStore(sql);
  const synthesizeRedTeamScenariosUseCase = new SynthesizeRedTeamScenariosUseCase(
    llmJudgeClient,
    testBankStore,
  );
  configureRepositoryExperimentRunStore(sql);
  const clickHouseClient = getClickHouseClient();
  const monitorEvalResultStore = new MonitorEvalResultStore(sql);
  const evaluateTraceMonitor = new EvaluateTraceMonitorUseCase(
    traceRepository,
    new EvaluateTracesDirectlyUseCase(traceRepository),
    clickHouseClient,
    monitorEvalResultStore,
  );
  const simulationRunner = new SimulationRunner(
    new CreateTraceUseCase(traceRepository),
    new AddStepUseCase(traceRepository),
    new CompleteTraceUseCase(traceRepository),
    agentExecutor,
    llmJudgeClient,
  );

  return {
    sql,
    useCases: {
      // ── Tracing ────────────────────────────────────────────────────────────
      createTrace: new CreateTraceUseCase(traceRepository),
      addStep: new AddStepUseCase(traceRepository),
      completeTrace: new CompleteTraceUseCase(traceRepository),
      failTrace: new FailTraceUseCase(traceRepository),
      getTrace: new GetTraceUseCase(traceRepository),
      listTraces: new ListTracesUseCase(traceRepository),
      // ── Evaluation ─────────────────────────────────────────────────────────
      createDatasetFromTraces: new CreateDatasetFromTracesUseCase(traceRepository, datasetRepository),
      addRunCasesToDataset: new AddRunCasesToDatasetUseCase(
        datasetRepository,
        evaluationRepository,
        new UploadExamplesUseCase(datasetRepository),
      ),
      evaluateTracesDirectly: new EvaluateTracesDirectlyUseCase(traceRepository),
      createDataset: new CreateDatasetUseCase(datasetRepository),
      updateDatasetSourceMetadata: new UpdateDatasetSourceMetadataUseCase(datasetRepository),
      uploadExamples: new UploadExamplesUseCase(datasetRepository),
      listDatasets: new ListDatasetsUseCase(datasetRepository),
      getDataset: new GetDatasetUseCase(datasetRepository),
      listDatasetVersions: new ListDatasetVersionsUseCase(datasetRepository),
      setCurrentDatasetVersion: new SetCurrentDatasetVersionUseCase(datasetRepository),
      assessDatasetQuality: new AssessDatasetQualityUseCase(datasetRepository),
      startEvaluationRun: new StartEvaluationRunUseCase(datasetRepository, evaluationRepository),
      executeEvaluationRun: new ExecuteEvaluationRunUseCase(
        datasetRepository,
        evaluationRepository,
        agentExecutor,
        caseMetricScorer,
      ),
      scoreCaseMetrics: caseMetricScorer,
      rerunEvaluationCases: new RerunEvaluationCasesUseCase(evaluationRepository, datasetRepository),
      getEvaluationRun: new GetEvaluationRunUseCase(evaluationRepository),
      listEvaluationRuns: new ListEvaluationRunsUseCase(evaluationRepository),
      listEvaluationRunSummaries: new ListEvaluationRunSummariesUseCase(
        evaluationRepository,
        datasetRepository,
      ),
      listEvaluationResults: new ListEvaluationResultsUseCase(evaluationRepository),
      executeEvaluationInline: new ExecuteEvaluationInlineUseCase(
        datasetRepository,
        evaluationRepository,
        promptRepository,
        caseMetricScorer,
      ),
      compareVersions: new CompareVersionsUseCase(datasetRepository, evaluationRepository),
      // ── Conversation Evaluation ────────────────────────────────────────────
      createConversationDataset: new CreateConversationDatasetUseCase(
        conversationDatasetRepository,
      ),
      uploadConversationExamples: new UploadConversationExamplesUseCase(
        conversationDatasetRepository,
      ),
      listConversationDatasets: new ListConversationDatasetsUseCase(
        conversationDatasetRepository,
      ),
      getConversationDataset: new GetConversationDatasetUseCase(
        conversationDatasetRepository,
      ),
      listConversationDatasetVersions: new ListConversationDatasetVersionsUseCase(
        conversationDatasetRepository,
      ),
      setCurrentConversationDatasetVersion: new SetCurrentConversationDatasetVersionUseCase(
        conversationDatasetRepository,
      ),
      startConversationEvalRun: new StartConversationEvalRunUseCase(
        conversationDatasetRepository,
        conversationEvaluationRepository,
      ),
      executeConversationEvalInline: new ExecuteConversationEvalInlineUseCase(
        conversationDatasetRepository,
        conversationEvaluationRepository,
        llmJudgeClient,
        caseMetricScorer,
      ),
      getConversationEvalRun: new GetConversationEvalRunUseCase(
        conversationEvaluationRepository,
      ),
      listConversationEvalRuns: new ListConversationEvalRunsUseCase(
        conversationEvaluationRepository,
      ),
      listConversationEvalRunSummaries: new ListConversationEvalRunSummariesUseCase(
        conversationEvaluationRepository,
        conversationDatasetRepository,
      ),
      listConversationEvalResults: new ListConversationEvalResultsUseCase(
        conversationEvaluationRepository,
      ),
      compareConversationVersions: new CompareConversationVersionsUseCase(
        conversationDatasetRepository,
        conversationEvaluationRepository,
      ),
      listRedTeamScenarios: new ListRedTeamScenariosUseCase(),
      executeRedTeamInline: new ExecuteRedTeamInlineUseCase(llmJudgeClient),
      listRedTeamRuns: new ListRedTeamRunsUseCase(redTeamRunStore),
      getRedTeamRun: new GetRedTeamRunUseCase(redTeamRunStore),
      createRedTeamRun: new CreateRedTeamRunUseCase(
        redTeamRunStore,
        testBankStore,
        synthesizeRedTeamScenariosUseCase,
      ),
      startRedTeamScenario: new StartRedTeamScenarioUseCase(redTeamRunStore),
      appendRedTeamTurn: new AppendRedTeamTurnUseCase(redTeamRunStore),
      finalizeRedTeamRun: new FinalizeRedTeamRunUseCase(redTeamRunStore),
      synthesizeRedTeamScenarios: synthesizeRedTeamScenariosUseCase,
      getRedTeamTestBank: new GetRedTeamTestBankUseCase(testBankStore),
      listRedTeamTestBanks: new ListRedTeamTestBanksUseCase(testBankStore),
      // ── Prompt Studio ──────────────────────────────────────────────────────
      pushPrompt: new PushPromptUseCase(promptRepository),
      pullPrompt: new PullPromptUseCase(promptRepository),
      listPromptVersions: new ListPromptVersionsUseCase(promptRepository),
    },
    annotationService,
    annotationQueueService,
    authService,
    userStore,
    sessionStore,
    apiKeyStore,
    projectMemberStore,
    organizationStore,
    organizationMemberStore,
    evalProjectOrgStore,
    promptRepository,
    llmJudgeIntegrationStore,
    observabilityMetricStore,
    monitorStore,
    monitorEvalResultStore,
    dashboardRecordStore,
    alertRuleStore,
    alertHistoryStore,
    alertWindowQuery,
    diagnosticStore,
    runDiagnosticScan,
    traceEvalStore,
    metricFeedbackService,
    promptOptimizationStore,
    agentExecutor,
    caseMetricScorer,
    adaptiveMetricService,
    adaptiveMetricStore,
    retuneAdaptiveMetric,
    recalculateAdaptiveMetric,
    recalculationStore,
    metricCalibrationService,
    exportAdaptiveMetric,
    importAdaptiveMetric,
    connectorRepository,
    evaluateTraceMonitor,
    simulationRunner,
    traceRepository,
  };
}

export function getContainer() {
  container ??= buildContainer();
  return container;
}
