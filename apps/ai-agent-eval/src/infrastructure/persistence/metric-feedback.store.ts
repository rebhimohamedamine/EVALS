import type {
  CreateMetricFeedbackInput,
  ListMetricFeedbackFilter,
  MetricFeedback,
  MetricFeedbackSummary,
} from "../../domain/metric-feedback";
import { RETUNE_MIN_FEEDBACK } from "../../domain/metric-retune";
import { readCollection, writeCollection } from "./json-file-store";
import { sqlNull } from "./postgres-helpers";
import type postgres from "postgres";

const FEEDBACK_FILE = "metric-feedback.json";

type MetricFeedbackRow = {
  id: string;
  project_id: string;
  metric_name: string;
  metric_version_id: string | null;
  source_type: MetricFeedback["sourceType"];
  source_id: string;
  entity_level: MetricFeedback["entityLevel"];
  entity_id: string;
  trace_id: string | null;
  span_id: string | null;
  automated_score: number | null;
  automated_label: string | null;
  automated_reason: string | null;
  verdict: MetricFeedback["verdict"];
  qualitative_feedback: string | null;
  suggested_score: number | null;
  reviewer_id: string;
  created_at: Date;
};

function rowToFeedback(row: MetricFeedbackRow): MetricFeedback {
  return {
    id: row.id,
    projectId: row.project_id,
    metricName: row.metric_name,
    metricVersionId: row.metric_version_id,
    sourceType: row.source_type,
    sourceId: row.source_id,
    entityLevel: row.entity_level,
    entityId: row.entity_id,
    traceId: row.trace_id,
    spanId: row.span_id ?? undefined,
    automatedScore: row.automated_score,
    automatedLabel: row.automated_label,
    automatedReason: row.automated_reason,
    verdict: row.verdict,
    qualitativeFeedback: row.qualitative_feedback,
    suggestedScore: row.suggested_score,
    reviewerId: row.reviewer_id,
    createdAt: row.created_at.toISOString(),
  };
}

function matchesFilter(
  feedback: MetricFeedback,
  filter: ListMetricFeedbackFilter,
): boolean {
  if (feedback.projectId !== filter.projectId) return false;
  if (filter.metricName && feedback.metricName !== filter.metricName) return false;
  if (filter.verdict && feedback.verdict !== filter.verdict) return false;
  if (filter.sourceType && feedback.sourceType !== filter.sourceType) return false;
  return true;
}

function summarize(
  metricName: string,
  rows: MetricFeedback[],
): MetricFeedbackSummary {
  const agree = rows.filter((row) => row.verdict === "agree").length;
  const disagree = rows.filter((row) => row.verdict === "disagree").length;
  return {
    metricName,
    total: rows.length,
    agree,
    disagree,
    readyForRetune: rows.length >= RETUNE_MIN_FEEDBACK && agree > 0 && disagree > 0,
  };
}

export class MetricFeedbackStore {
  constructor(private readonly sql?: postgres.Sql) {}

  async create(
    id: string,
    input: CreateMetricFeedbackInput,
    createdAt: string,
  ): Promise<MetricFeedback> {
    const feedback: MetricFeedback = {
      id,
      ...input,
      metricVersionId: input.metricVersionId ?? null,
      traceId: input.traceId ?? null,
      automatedScore: input.automatedScore ?? null,
      automatedLabel: input.automatedLabel ?? null,
      automatedReason: input.automatedReason ?? null,
      qualitativeFeedback: input.qualitativeFeedback ?? null,
      suggestedScore: input.suggestedScore ?? null,
      createdAt,
    };

    if (!this.sql) {
      const all = await readCollection<MetricFeedback>(FEEDBACK_FILE);
      all.push(feedback);
      await writeCollection(FEEDBACK_FILE, all);
      return feedback;
    }

    await this.sql`
      INSERT INTO metric_feedback (
        id, project_id, metric_name, metric_version_id, source_type, source_id,
        entity_level, entity_id, trace_id, span_id, automated_score, automated_label,
        automated_reason, verdict, qualitative_feedback, suggested_score,
        reviewer_id, created_at
      ) VALUES (
        ${feedback.id},
        ${feedback.projectId},
        ${feedback.metricName},
        ${sqlNull(feedback.metricVersionId)},
        ${feedback.sourceType},
        ${feedback.sourceId},
        ${feedback.entityLevel},
        ${feedback.entityId},
        ${sqlNull(feedback.traceId)},
        ${sqlNull(feedback.spanId)},
        ${sqlNull(feedback.automatedScore)},
        ${sqlNull(feedback.automatedLabel)},
        ${sqlNull(feedback.automatedReason)},
        ${feedback.verdict},
        ${sqlNull(feedback.qualitativeFeedback)},
        ${sqlNull(feedback.suggestedScore)},
        ${feedback.reviewerId},
        ${feedback.createdAt}
      )
    `;

    return feedback;
  }

  async list(filter: ListMetricFeedbackFilter): Promise<MetricFeedback[]> {
    const limit = filter.limit ?? 100;

    if (!this.sql) {
      return (await readCollection<MetricFeedback>(FEEDBACK_FILE))
        .filter((row) => matchesFilter(row, filter))
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .slice(0, limit);
    }

    const rows = filter.metricName
      ? filter.verdict
        ? await this.sql<MetricFeedbackRow[]>`
            SELECT *
            FROM metric_feedback
            WHERE project_id = ${filter.projectId}
              AND metric_name = ${filter.metricName}
              AND verdict = ${filter.verdict}
            ORDER BY created_at DESC
            LIMIT ${limit}
          `
        : await this.sql<MetricFeedbackRow[]>`
            SELECT *
            FROM metric_feedback
            WHERE project_id = ${filter.projectId}
              AND metric_name = ${filter.metricName}
            ORDER BY created_at DESC
            LIMIT ${limit}
          `
      : await this.sql<MetricFeedbackRow[]>`
          SELECT *
          FROM metric_feedback
          WHERE project_id = ${filter.projectId}
          ORDER BY created_at DESC
          LIMIT ${limit}
        `;

    return rows
      .map(rowToFeedback)
      .filter((row) =>
        filter.sourceType ? row.sourceType === filter.sourceType : true,
      );
  }

  async summary(
    projectId: string,
    metricName: string,
  ): Promise<MetricFeedbackSummary> {
    if (!this.sql) {
      const rows = (await readCollection<MetricFeedback>(FEEDBACK_FILE)).filter(
        (row) => row.projectId === projectId && row.metricName === metricName,
      );
      return summarize(metricName, rows);
    }

    const [counts] = await this.sql<
      Array<{ total: string; agree: string; disagree: string }>
    >`
      SELECT
        COUNT(*)::text AS total,
        COUNT(*) FILTER (WHERE verdict = 'agree')::text AS agree,
        COUNT(*) FILTER (WHERE verdict = 'disagree')::text AS disagree
      FROM metric_feedback
      WHERE project_id = ${projectId}
        AND metric_name = ${metricName}
    `;

    const total = Number(counts?.total ?? 0);
    const agree = Number(counts?.agree ?? 0);
    const disagree = Number(counts?.disagree ?? 0);

    return {
      metricName,
      total,
      agree,
      disagree,
      readyForRetune: total >= RETUNE_MIN_FEEDBACK && agree > 0 && disagree > 0,
    };
  }
}
