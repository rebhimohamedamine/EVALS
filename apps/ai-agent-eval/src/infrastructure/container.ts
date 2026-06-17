import postgres from "postgres";
import { createTraceRepository } from "./clickhouse/create-trace-repository";
import { resolveStorageBackend } from "./clickhouse/storage-backend";
import { PostgresDatasetRepository } from "./persistence/postgres-dataset.repository";
import { JsonFileDatasetRepository } from "./persistence/json-file-dataset.repository";
import { PostgresEvaluationRepository } from "./persistence/postgres-evaluation.repository";
import { JsonFileEvaluationRepository } from "./persistence/json-file-evaluation.repository";
import { PostgresConversationDatasetRepository } from "./persistence/postgres-conversation-dataset.repository";
import { JsonFileConversationDatasetRepository } from "./persistence/json-file-conversation-dataset.repository";
import { PostgresConversationEvalRepository } from "./persistence/postgres-conversation-eval.repository";
import { JsonFileConversationEvalRepository } from "./persistence/json-file-conversation-eval.repository";
import { PostgresPromptRepository } from "./persistence/postgres-prompt.repository";
import { JsonFilePromptRepository } from "./persistence/json-file-prompt.repository";
import { getDataDir } from "./persistence/json-file-store";
import { JsonFileAnnotationStore } from "./persistence/annotation.store";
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
  StartEvaluationRunUseCase,
  AssessDatasetQualityUseCase,
  ExecuteEvaluationRunUseCase,
  GetEvaluationRunUseCase,
  ListEvaluationRunsUseCase,
  ListEvaluationRunSummariesUseCase,
  ListEvaluationResultsUseCase,
  CreateDatasetFromTracesUseCase,
  EvaluateTracesDirectlyUseCase,
  ExecuteEvaluationInlineUseCase,
  CompareVersionsUseCase,
  CreateConversationDatasetUseCase,
  UploadConversationExamplesUseCase,
  ListConversationDatasetsUseCase,
  GetConversationDatasetUseCase,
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
} from "../application";
import { AnnotationService } from "../annotation/annotation.service";
import { JsonFileNoCodePipelineRepository } from "./persistence/json-file-nocode-pipeline.repository";
import { LLMJudgeIntegrationStore } from "./persistence/llm-judge-integration.store";
import { ObservabilityMetricStore } from "./persistence/observability-metric.store";


// ─── Wire once, reuse everywhere ─────────────────────────────────────────────

let container: ReturnType<typeof buildContainer> | undefined;

function buildContainer() {
  const databaseUrl = process.env["DATABASE_URL"];
  const dbPoolMax = Number(process.env["DB_POOL_MAX"] ?? 3);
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

  const sql = databaseUrl
    ? postgres(databaseUrl, {
        // Keep the pool small — Guepard free tier has limited concurrent connections.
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
      })
    : undefined;

  const traceRepository = createTraceRepository({
    sql,
    storageBackend: resolveStorageBackend(),
  });

  const datasetRepository = sql
    ? new PostgresDatasetRepository(sql)
    : new JsonFileDatasetRepository();

  const evaluationRepository = sql
    ? new PostgresEvaluationRepository(sql)
    : new JsonFileEvaluationRepository();

  const conversationDatasetRepository = sql
    ? new PostgresConversationDatasetRepository(sql)
    : new JsonFileConversationDatasetRepository();

  const conversationEvaluationRepository = sql
    ? new PostgresConversationEvalRepository(sql)
    : new JsonFileConversationEvalRepository();

  const promptRepository = sql
    ? new PostgresPromptRepository(sql)
    : new JsonFilePromptRepository();

  const annotationStore = new JsonFileAnnotationStore();
  const annotationService = new AnnotationService(
    annotationStore,
    traceRepository,
  );

  const connectorRepository = new JsonFileNoCodePipelineRepository();
  const agentExecutor = new ConnectorAgentExecutorAdapter(connectorRepository);
  const llmJudgeClient = isLLMJudgeClientConfigured()
    ? createLLMJudgeClient()
    : undefined;
  const llmJudgeIntegrationStore = new LLMJudgeIntegrationStore(sql);
  const observabilityMetricStore = new ObservabilityMetricStore(sql);

  if (!databaseUrl) {
    console.warn(
      `[ai-agent-eval] DATABASE_URL not set — using JSON file store at: ${getDataDir()}`,
    );
  }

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
      evaluateTracesDirectly: new EvaluateTracesDirectlyUseCase(traceRepository),
      createDataset: new CreateDatasetUseCase(datasetRepository),
      updateDatasetSourceMetadata: new UpdateDatasetSourceMetadataUseCase(datasetRepository),
      uploadExamples: new UploadExamplesUseCase(datasetRepository),
      listDatasets: new ListDatasetsUseCase(datasetRepository),
      getDataset: new GetDatasetUseCase(datasetRepository),
      assessDatasetQuality: new AssessDatasetQualityUseCase(datasetRepository),
      startEvaluationRun: new StartEvaluationRunUseCase(datasetRepository, evaluationRepository),
      executeEvaluationRun: new ExecuteEvaluationRunUseCase(datasetRepository, evaluationRepository, agentExecutor),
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
        llmJudgeClient,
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
      startConversationEvalRun: new StartConversationEvalRunUseCase(
        conversationDatasetRepository,
        conversationEvaluationRepository,
      ),
      executeConversationEvalInline: new ExecuteConversationEvalInlineUseCase(
        conversationDatasetRepository,
        conversationEvaluationRepository,
        llmJudgeClient,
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
      executeRedTeamInline: new ExecuteRedTeamInlineUseCase(),
      listRedTeamRuns: new ListRedTeamRunsUseCase(),
      getRedTeamRun: new GetRedTeamRunUseCase(),
      createRedTeamRun: new CreateRedTeamRunUseCase(),
      startRedTeamScenario: new StartRedTeamScenarioUseCase(),
      appendRedTeamTurn: new AppendRedTeamTurnUseCase(),
      finalizeRedTeamRun: new FinalizeRedTeamRunUseCase(),
      // ── Prompt Studio ──────────────────────────────────────────────────────
      pushPrompt: new PushPromptUseCase(promptRepository),
      pullPrompt: new PullPromptUseCase(promptRepository),
      listPromptVersions: new ListPromptVersionsUseCase(promptRepository),
    },
    annotationService,
    promptRepository,
    llmJudgeIntegrationStore,
    observabilityMetricStore,
    traceRepository,
  };
}

export function getContainer() {
  container ??= buildContainer();
  return container;
}
