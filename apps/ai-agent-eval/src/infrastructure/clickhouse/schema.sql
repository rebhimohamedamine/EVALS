CREATE DATABASE IF NOT EXISTS qwery_eval;

CREATE TABLE IF NOT EXISTS qwery_eval.trace_summaries
(
    ProjectId String,
    TraceId String,
    ApiKey String,
    ConversationId String,
    AgentVersion String,
    ModelName String,
    Status String,
    Input String,
    Output String,
    Error Nullable(String),
    TotalLatencyMs UInt32,
    PromptTokens UInt32,
    CompletionTokens UInt32,
    TotalTokens UInt32,
    CostUsd Nullable(Float64),
    SpanCount UInt16,
    ToolCalls String,
    Metadata String,
    StartedAt DateTime64(3),
    EndedAt Nullable(DateTime64(3)),
    UpdatedAt DateTime64(3)
)
ENGINE = ReplacingMergeTree(UpdatedAt)
PARTITION BY toYYYYMM(StartedAt)
ORDER BY (ProjectId, StartedAt, TraceId);

CREATE TABLE IF NOT EXISTS qwery_eval.spans
(
    ProjectId String,
    TraceId String,
    SpanId String,
    ParentSpanId Nullable(String),
    Sequence UInt16,
    Type String,
    Name String,
    Input String,
    Output String,
    Error Nullable(String),
    LatencyMs UInt32,
    PromptTokens Nullable(UInt32),
    CompletionTokens Nullable(UInt32),
    TotalTokens Nullable(UInt32),
    Metadata String,
    StartedAt DateTime64(3),
    EndedAt DateTime64(3),
    UpdatedAt DateTime64(3)
)
ENGINE = ReplacingMergeTree(UpdatedAt)
PARTITION BY toYYYYMM(StartedAt)
ORDER BY (ProjectId, TraceId, SpanId);

-- CREATE TABLE IF NOT EXISTS above is a no-op against an already-existing
-- table, so this ALTER re-runs (harmlessly, IF NOT EXISTS) on every
-- migration to self-heal any cluster created before ParentSpanId existed.
ALTER TABLE qwery_eval.spans ADD COLUMN IF NOT EXISTS ParentSpanId Nullable(String);

CREATE TABLE IF NOT EXISTS qwery_eval.eval_results
(
    ProjectId String,
    RunId String,
    ResultId String,
    ExampleId String,
    AgentOutput String,
    Metrics String,
    CreatedAt DateTime64(3),
    UpdatedAt DateTime64(3)
)
ENGINE = ReplacingMergeTree(UpdatedAt)
PARTITION BY toYYYYMM(CreatedAt)
ORDER BY (ProjectId, RunId, ResultId);
