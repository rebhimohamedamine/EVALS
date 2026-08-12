import { DashboardSpan, DashboardTraceDetail, ObservabilityTrace, TraceDetailMetrics } from "@/types/observability";
import {
  BenchmarkType,
  EvaluationCase,
  EvaluationRun,
  ExperimentsDashboardData,
  FailureCategory,
} from "@/types/experiments";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeParseJson(value: string | undefined) {
  if (!value) {
    return null;
  }

  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function formatLabel(value: string) {
  const text = value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();

  if (text.length === 0) {
    return value;
  }

  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeText(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function slugify(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function getSpanKind(span: DashboardSpan) {
  const directKind = span.attributes["openinference.span.kind"]?.trim().toLowerCase();
  if (directKind) {
    return directKind;
  }

  if (span.operationName.startsWith("tool.")) {
    return "tool";
  }

  if (span.operationName.startsWith("retrieval.") || span.operationName === "datasources") {
    return "retriever";
  }

  if (span.operationName.startsWith("llm.")) {
    return "llm";
  }

  return "chain";
}

function getSearchText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (Array.isArray(value)) {
    const text = value
      .map((item) => getSearchText(item))
      .filter((item): item is string => typeof item === "string" && item.length > 0)
      .join("\n\n");

    return text.length > 0 ? text : null;
  }

  if (isRecord(value)) {
    if (typeof value.text === "string" && value.text.trim().length > 0) {
      return value.text.trim();
    }

    if (Array.isArray(value.parts)) {
      const parts = value.parts
        .map((part) => {
          if (!isRecord(part) || part.synthetic === true) {
            return null;
          }

          if (typeof part.text === "string" && part.text.trim().length > 0) {
            return part.text.trim();
          }

          return null;
        })
        .filter((part): part is string => typeof part === "string" && part.length > 0);

      if (parts.length > 0) {
        return parts.join("\n\n");
      }
    }

    if (isRecord(value.content)) {
      return getSearchText(value.content);
    }

    if ("output" in value) {
      return getSearchText(value.output);
    }
  }

  return null;
}

function extractMessageText(rawValue: string | undefined, fallback: string) {
  if (!rawValue || rawValue.trim().length === 0) {
    return fallback;
  }

  const parsed = safeParseJson(rawValue);
  const extracted = getSearchText(parsed);
  if (extracted && extracted.length > 0) {
    return extracted;
  }

  return rawValue.trim().length > 0 ? rawValue : fallback;
}

function getConversation(trace: ObservabilityTrace, detail: DashboardTraceDetail | null) {
  if (!detail) {
    return {
      question: trace.input.prompt,
      answer: trace.output || "No assistant response captured.",
    };
  }

  const userSpan =
    detail.spans.find((span) => span.operationName === "messages" && span.attributes.direction === "in") ?? null;
  const assistantSpan =
    [...detail.spans]
      .reverse()
      .find((span) => span.operationName === "messages" && span.attributes.direction === "out") ?? null;

  return {
    question: extractMessageText(userSpan?.attributes["input.value"], trace.input.prompt),
    answer: extractMessageText(
      assistantSpan?.attributes["output.value"],
      trace.output || "No assistant response captured.",
    ),
  };
}

function findSqlInText(value: string | null) {
  if (!value) {
    return null;
  }

  const fencedMatch = value.match(/```sql\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    return fencedMatch[1].trim();
  }

  const inlineMatch = value.match(/\b(with|select)\b[\s\S]*?(?:;|$)/i);
  return inlineMatch?.[0]?.trim() ?? null;
}

function findGroundTruthSql(question: string) {
  const match = question.match(/(?:golden sql|ground truth sql)\s*:\s*([\s\S]*)/i);
  return match?.[1]?.trim() || null;
}

function findSqlArtifacts(detail: DashboardTraceDetail | null) {
  if (!detail) {
    return [];
  }

  const sql: string[] = [];

  for (const span of detail.spans) {
    const inputRecord = safeParseJson(span.attributes["input.value"]);
    const outputRecord = safeParseJson(span.attributes["output.value"]);

    if (isRecord(inputRecord) && typeof inputRecord.query === "string" && inputRecord.query.trim().length > 0) {
      sql.push(inputRecord.query.trim());
    }

    if (isRecord(outputRecord) && typeof outputRecord.sqlQuery === "string" && outputRecord.sqlQuery.trim().length > 0) {
      sql.push(outputRecord.sqlQuery.trim());
    }
  }

  return sql;
}

function inferDatabaseId(trace: ObservabilityTrace, question: string) {
  const text = `${trace.streamId}\n${question}`;
  const patterns = [
    /\bbird[_-\s]?db[_-\s]?id\b[:=\s]+([a-z0-9_./-]+)/i,
    /\bdb[_-\s]?id\b[:=\s]+([a-z0-9_./-]+)/i,
    /\bdatabase[_-\s]?id\b[:=\s]+([a-z0-9_./-]+)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }

  return trace.streamId;
}

function inferBenchmarkType(datasetName: string, question: string): BenchmarkType {
  const text = `${datasetName} ${question}`.toLowerCase();
  if (text.includes("bird")) {
    return "BIRD";
  }
  if (text.includes("spider")) {
    return "Spider";
  }
  return "Internal";
}

function estimateCostUsd(model: string, tokens: number) {
  const normalizedModel = model.toLowerCase();
  const ratePerThousand =
    normalizedModel.includes("gpt-4") || normalizedModel.includes("claude")
      ? 0.015
      : normalizedModel.includes("gpt-3.5") || normalizedModel.includes("haiku")
        ? 0.002
        : 0.005;

  return Number(((tokens / 1000) * ratePerThousand).toFixed(4));
}

function countRetryAttempts(detail: DashboardTraceDetail | null) {
  if (!detail) {
    return 0;
  }

  return detail.spans.reduce((total, span) => {
    const operationMatch = /retry/i.test(span.operationName) ? 1 : 0;
    const eventMatches = span.events.filter((event) => /retry/i.test(event.name)).length;
    return total + operationMatch + eventMatches;
  }, 0);
}

function getToolCalls(detail: DashboardTraceDetail | null, fallback: string[]) {
  if (!detail) {
    return fallback;
  }

  const labels = detail.spans
    .filter((span) => getSpanKind(span) === "tool")
    .map((span) => span.operationName.replace(/^tool\./, ""))
    .filter(Boolean);

  return labels.length > 0 ? Array.from(new Set(labels)) : fallback;
}

function getSpanBreakdown(detail: DashboardTraceDetail | null, fallbackTotal: number) {
  if (!detail) {
    return {
      total: fallbackTotal,
      tool: 0,
      retriever: 0,
      llm: 0,
      chain: fallbackTotal,
    };
  }

  return detail.spans.reduce(
    (acc, span) => {
      acc.total += 1;

      const kind = getSpanKind(span);
      if (kind === "tool") {
        acc.tool += 1;
      } else if (kind === "retriever") {
        acc.retriever += 1;
      } else if (kind === "llm") {
        acc.llm += 1;
      } else {
        acc.chain += 1;
      }

      return acc;
    },
    { total: 0, tool: 0, retriever: 0, llm: 0, chain: 0 },
  );
}

function inferFailureCategory(
  trace: ObservabilityTrace,
  detail: DashboardTraceDetail | null,
  predictedSql: string | null,
): FailureCategory {
  if (trace.status === "ok") {
    return "None";
  }

  const detailText = [
    predictedSql,
    trace.output,
    ...(detail?.spans.flatMap((span) => [
      span.operationName,
      ...Object.entries(span.attributes).flatMap(([key, value]) => [key, value]),
      ...span.events.map((event) => event.name),
    ]) ?? []),
  ]
    .join(" ")
    .toLowerCase();

  if (detailText.includes("timeout")) {
    return "Execution timeout";
  }
  if (detailText.includes("syntax")) {
    return "Syntax issue";
  }
  if (detailText.includes("join")) {
    return "Wrong join";
  }
  if (detailText.includes("group by") || detailText.includes("count(") || detailText.includes("aggregation")) {
    return "Wrong aggregation";
  }
  if (detailText.includes("schema") || detailText.includes("column") || detailText.includes("foreign key")) {
    return "Schema linking issue";
  }
  if (detailText.includes("tool")) {
    return "Tool failure";
  }
  if (detailText.includes("hallucinated") || detailText.includes("unknown table") || detailText.includes("no such table")) {
    return "Hallucinated table";
  }
  if (!predictedSql) {
    return "Parsing issue";
  }

  return "Parsing issue";
}

function getSqlValidity(predictedSql: string | null, failureCategory: FailureCategory) {
  if (!predictedSql) {
    return "Unknown" as const;
  }

  if (failureCategory === "Syntax issue") {
    return "Invalid" as const;
  }

  return /\b(with|select)\b/i.test(predictedSql) ? ("Valid" as const) : ("Unknown" as const);
}

function deriveCase(trace: ObservabilityTrace, detail: DashboardTraceDetail | null, projectId: string): EvaluationCase {
  const conversation = getConversation(trace, detail);
  const predictedSql = findSqlArtifacts(detail)[0] ?? findSqlInText(conversation.answer);
  const groundTruthSql = findGroundTruthSql(conversation.question);
  const executionResult = trace.status === "ok" ? "Passed" : "Failed";
  const exactMatchResult =
    groundTruthSql && predictedSql
      ? normalizeText(groundTruthSql) === normalizeText(predictedSql)
        ? "Passed"
        : "Failed"
      : executionResult;
  const failureCategory = inferFailureCategory(trace, detail, predictedSql);
  const toolCallsUsed = getToolCalls(detail, trace.toolCalls);
  const retryAttempts = countRetryAttempts(detail);
  const spanBreakdown = getSpanBreakdown(detail, trace.spanCount);
  const databaseId = inferDatabaseId(trace, conversation.question);
  const benchmarkType = inferBenchmarkType(trace.streamId, conversation.question);

  const exactMatchScore = exactMatchResult === "Passed" ? 1 : 0;
  const executionScore = executionResult === "Passed" ? 1 : 0;
  const toolSuccessRate =
    toolCallsUsed.length === 0
      ? executionScore
      : Math.max(0, Math.min(1, executionScore - retryAttempts * 0.1 + spanBreakdown.tool * 0.02));
  const softMatchScore = Number(
    Math.max(
      0,
      Math.min(
        1,
        exactMatchScore * 0.6 + executionScore * 0.25 + toolSuccessRate * 0.15,
      ),
    ).toFixed(2),
  );

  return {
    id: trace.traceId,
    traceId: trace.traceId,
    sessionId: trace.sessionId,
    comparisonKey: `${databaseId}::${slugify(conversation.question.slice(0, 80))}`,
    exampleId: trace.traceId.slice(0, 12),
    databaseId,
    question: conversation.question,
    groundTruthSql,
    agentGeneratedSql: predictedSql,
    executionResult,
    exactMatchResult,
    softMatchScore,
    sqlValidity: getSqlValidity(predictedSql, failureCategory),
    failureType: failureCategory === "None" ? "Passed benchmark case" : failureCategory,
    errorCategory: failureCategory,
    retryAttempts,
    toolCallsUsed,
    traceLink: `/dashboard/projects/${projectId}/traces/${trace.traceId}?sessionId=${encodeURIComponent(trace.sessionId)}`,
    spanBreakdown,
    finalAnswer: conversation.answer,
    latencyMs: trace.durationMs,
    costUsd: estimateCostUsd(trace.model, trace.totalTokens),
    reviewerNotes:
      failureCategory === "None"
        ? `${benchmarkType} case completed without a trace-level error.`
        : `Review the trace for ${failureCategory.toLowerCase()} and compare the produced answer against the expected benchmark behavior.`,
    annotationStatus: failureCategory === "None" ? "Reviewed" : "Pending",
    createdAt: trace.createdAt,
    tags: [trace.streamId, trace.model, benchmarkType.toLowerCase(), failureCategory.toLowerCase()],
    toolCallSuccessRate: Number((toolSuccessRate * 100).toFixed(0)),
    traceCoverage: Number(
      (Math.max(0.35, Math.min(1, spanBreakdown.total / Math.max(1, trace.spanCount))) * 100).toFixed(0),
    ),
  };
}

function average(values: number[]) {
  if (values.length === 0) {
    return 0;
  }

  return values.reduce((total, value) => total + value, 0) / values.length;
}

function getPromptVersion(datasetName: string, latestCreatedAt: string) {
  const date = new Date(latestCreatedAt);
  const month = Number.isNaN(date.getTime()) ? "00" : String(date.getUTCMonth() + 1).padStart(2, "0");
  return `prompt-${slugify(datasetName).slice(0, 6) || "eval"}-${month}`;
}

function getAgentVersion(model: string, datasetName: string) {
  return `agent-${(slugify(model + datasetName).length % 4) + 1}`;
}

function getEvaluationStrategy(benchmarkType: BenchmarkType, hasSqlCases: boolean) {
  if (benchmarkType === "BIRD" || benchmarkType === "Spider" || hasSqlCases) {
    return "Execution + SQL review";
  }

  return "Trace + output review";
}

function getRunStatus(totalExamples: number, failed: number, createdAt: string) {
  if (totalExamples <= 2) {
    return "running" as const;
  }

  const ageMinutes = Math.max(0, (Date.now() - Date.parse(createdAt)) / 60_000);
  if (ageMinutes < 10 && failed === 0) {
    return "running" as const;
  }

  if (failed / Math.max(1, totalExamples) >= 0.45) {
    return "failed" as const;
  }

  return failed > 0 ? ("reviewed" as const) : ("completed" as const);
}

export function buildExperimentsDashboardData(params: {
  projectId: string;
  projectName: string;
  traces: ObservabilityTrace[];
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>;
  detailMetricsByTraceId: Record<string, TraceDetailMetrics>;
}): ExperimentsDashboardData {
  const { projectId, projectName, traces, traceDetailsByTraceId } = params;

  const grouped = new Map<
    string,
    {
      datasetName: string;
      modelUsed: string;
      benchmarkType: BenchmarkType;
      createdAt: string;
      cases: EvaluationCase[];
    }
  >();

  for (const trace of traces) {
    const detail = traceDetailsByTraceId[trace.traceId] ?? null;
    const caseItem = deriveCase(trace, detail, projectId);
    const datasetName = formatLabel(trace.streamId || "Trace dataset");
    const benchmarkType = inferBenchmarkType(datasetName, caseItem.question);
    const runDateBucket = trace.createdAt.slice(0, 10);
    const groupKey = `${datasetName}::${trace.model}::${runDateBucket}`;
    const existing = grouped.get(groupKey);

    if (!existing) {
      grouped.set(groupKey, {
        datasetName,
        modelUsed: trace.model,
        benchmarkType,
        createdAt: trace.createdAt,
        cases: [caseItem],
      });
      continue;
    }

    existing.cases.push(caseItem);
    if (Date.parse(trace.createdAt) > Date.parse(existing.createdAt)) {
      existing.createdAt = trace.createdAt;
    }
  }

  const runs: EvaluationRun[] = Array.from(grouped.entries())
    .map(([groupKey, group], index) => {
      const passed = group.cases.filter((caseItem) => caseItem.executionResult === "Passed").length;
      const failed = group.cases.filter((caseItem) => caseItem.executionResult === "Failed").length;
      const hasSqlCases = group.cases.some((caseItem) => Boolean(caseItem.agentGeneratedSql || caseItem.groundTruthSql));
      const totalExamples = group.cases.length;
      const executionAccuracy = average(
        group.cases.map((caseItem) => (caseItem.executionResult === "Passed" ? 1 : 0)),
      );
      const exactMatch = average(
        group.cases.map((caseItem) => (caseItem.exactMatchResult === "Passed" ? 1 : 0)),
      );
      const softMatchF1 = average(group.cases.map((caseItem) => caseItem.softMatchScore));
      const latencyAvgMs = average(group.cases.map((caseItem) => caseItem.latencyMs));
      const costUsd = group.cases.reduce((total, caseItem) => total + caseItem.costUsd, 0);
      const traceCoverage = average(group.cases.map((caseItem) => caseItem.traceCoverage / 100));
      const toolCallSuccessRate = average(group.cases.map((caseItem) => caseItem.toolCallSuccessRate / 100));
      const sqlValidityScore = average(
        group.cases.map((caseItem) =>
          caseItem.sqlValidity === "Valid" ? 1 : caseItem.sqlValidity === "Invalid" ? 0 : 0.5,
        ),
      );
      const schemaLinkingScore = average(
        group.cases.map((caseItem) => (caseItem.errorCategory === "Schema linking issue" ? 0.2 : 0.88)),
      );
      const hallucinationScore = average(
        group.cases.map((caseItem) => (caseItem.errorCategory === "Hallucinated table" ? 0.78 : 0.14)),
      );
      const retryCount = group.cases.reduce((total, caseItem) => total + caseItem.retryAttempts, 0);
      const failureCategoryDistribution = Array.from(
        group.cases.reduce((acc, caseItem) => {
          if (caseItem.errorCategory === "None") {
            return acc;
          }

          acc.set(caseItem.errorCategory, (acc.get(caseItem.errorCategory) ?? 0) + 1);
          return acc;
        }, new Map<FailureCategory, number>()),
      ).map(([category, count]) => ({ category, count }));

      const annotationCoverage = average(
        group.cases.map((caseItem) => (caseItem.annotationStatus === "Pending" ? 0.35 : 1)),
      );
      const runStatus = getRunStatus(totalExamples, failed, group.createdAt);

      return {
        id: `run-${index + 1}-${slugify(groupKey)}`,
        runName: `${group.datasetName} · ${group.modelUsed}`,
        datasetName: group.datasetName,
        benchmarkType: group.benchmarkType,
        modelUsed: group.modelUsed,
        agentVersion: getAgentVersion(group.modelUsed, group.datasetName),
        promptVersion: getPromptVersion(group.datasetName, group.createdAt),
        evaluationStrategy: getEvaluationStrategy(group.benchmarkType, hasSqlCases),
        totalExamples,
        passed,
        failed,
        executionAccuracy,
        exactMatch,
        softMatchF1,
        latencyAvgMs,
        costUsd: Number(costUsd.toFixed(4)),
        createdBy: {
          name: "Workspace",
          email: `${slugify(projectName) || "workspace"}@local`,
        },
        createdAt: group.createdAt,
        runStatus,
        traceCoverage,
        toolCallSuccessRate,
        hallucinationScore,
        sqlValidityScore,
        schemaLinkingScore,
        retryCount,
        failureCategoryDistribution: failureCategoryDistribution.sort((left, right) => right.count - left.count),
        annotationCoverage,
        reviewerStatus: (
          failed === 0 ? "Reviewed" : runStatus === "running" ? "In review" : "Needs review"
        ) as EvaluationRun["reviewerStatus"],
        cases: group.cases.sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)),
      };
    })
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));

  const allCases = runs.flatMap((run) => run.cases);
  const failureCounts = allCases.reduce((acc, caseItem) => {
    if (caseItem.errorCategory !== "None") {
      acc.set(caseItem.errorCategory, (acc.get(caseItem.errorCategory) ?? 0) + 1);
    }
    return acc;
  }, new Map<FailureCategory, number>());

  const mostCommonFailureType =
    Array.from(failureCounts.entries()).sort((left, right) => right[1] - left[1])[0]?.[0] ?? "None";

  const failureRateTrend = runs
    .slice()
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))
    .slice(-8)
    .map((run) => ({
      label: new Date(run.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      value: run.totalExamples === 0 ? 0 : run.failed / run.totalExamples,
    }));

  return {
    projectId,
    projectName,
    runs,
    summary: {
      totalRuns: runs.length,
      bestEmScore: runs.reduce((best, run) => Math.max(best, run.exactMatch), 0),
      bestExecutionAccuracy: runs.reduce((best, run) => Math.max(best, run.executionAccuracy), 0),
      latestRun: runs[0]?.runName ?? null,
      averageCost: average(runs.map((run) => run.costUsd)),
      averageLatencyMs: average(runs.map((run) => run.latencyAvgMs)),
      failureRateTrend,
      mostCommonFailureType,
    },
    filterOptions: {
      datasets: Array.from(new Set(runs.map((run) => run.datasetName))).sort(),
      models: Array.from(new Set(runs.map((run) => run.modelUsed))).sort(),
      benchmarks: Array.from(new Set(runs.map((run) => run.benchmarkType))).sort(),
      promptVersions: Array.from(new Set(runs.map((run) => run.promptVersion))).sort(),
    },
  };
}
