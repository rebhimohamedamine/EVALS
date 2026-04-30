// Eval-only barrel — imports evalSuite and EvalClient without touching the
// rest of the tracing-sdk (which requires other modules to be built first).
export { EvalClient, EvalClientError } from './eval-client';
export { evalSuite } from './eval-runner';
export { evalConversation } from './conversation-runner';
export { BirdBenchmark, BirdTask } from './benchmarks';
export { generateSyntheticDataset } from './synthetic';
export {
  EvalDataset,
  ConversationEvalDataset,
} from './eval-dataset';
export type {
  EvalCase,
  EvalSuiteOptions,
  EvalSuiteResult,
  EvalCaseResult,
  MetricScore,
  CustomMetric,
  BuiltInMetricsConfig,
  SqlMetricName,
  ChartMetricName,
  ToolMetricName,
  OverallMetricName,
  SpanMetricName,
  TraceMetricName,
  SessionMetricName,
  InlineOutput,
  InlineExecuteResponse,
  EvalMetricLevel,
  EvalMetricComponent,
  EvalMetricKind,
  EvalMetricUnit,
  EvalSpanEvidence,
  EvalTraceEvidence,
  EvalSessionEvidence,
  EvalEvidenceResolver,
  ConversationMessage,
  ConversationTurnSpec,
  ConversationMetricName,
  ConversationMetricsConfig,
  ConversationCustomTurnMetric,
  ConversationCustomMetric,
  ConversationEvalCase,
  ConversationEvalSuiteOptions,
  ConversationTurnResult,
  ConversationCaseResult,
  ConversationEvalSuiteResult,
  ConversationInlineOutput,
  ConversationInlineExecuteResponse,
  ConversationVersionComparisonResult,
} from './types';
export type {
  Golden,
  ConversationGolden,
  EvalDatasetOptions,
  ConversationEvalDatasetOptions,
  PushOptions,
  PullOptions,
} from './eval-dataset';
export type {
  SyntheticPipelineOutput,
} from './synthetic';
export type {
  BirdBenchmarkMeta,
  BirdBenchmarkOptions,
  BirdCaseResult,
  BirdDifficulty,
  BirdEvaluateOptions,
  BirdExample,
  BirdMetricResult,
  BirdSplit,
  SyntheticBenchmarkCase,
  SyntheticBenchmarkDataset,
  SyntheticBenchmarkDatasource,
  SyntheticDifficulty,
  SyntheticExpectedBehavior,
} from './benchmarks';
export type {
  SyntheticColumnSpec,
  SyntheticColumnType,
  SyntheticGenerationOptions,
  SyntheticLlmConfig,
  SyntheticSchemaSpec,
  SyntheticTableSpec,
} from './synthetic';
