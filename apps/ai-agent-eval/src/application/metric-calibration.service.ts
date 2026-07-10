import type { MetricCalibrationDetail, MetricCalibrationEntry } from "../domain/metric-calibration";
import { isReadyForRetune } from "../domain/metric-retune";
import type { MetricFeedback } from "../domain/metric-feedback";
import {
  getMetricLevel,
  isLlmJudgeMetric,
  LLM_JUDGE_METRIC_NAMES,
} from "../rubrics/llm-judge-seeds";
import type { AdaptiveMetricService } from "./adaptive-metric.service";
import type { MetricFeedbackService } from "./metric-feedback.service";
import type { MetricRecalculationStore } from "../infrastructure/persistence/metric-recalculation.store";

function agreementRate(agree: number, total: number): number | null {
  if (total === 0) return null;
  return agree / total;
}

function buildVersionStats(feedback: MetricFeedback[]) {
  const byVersion = new Map<string | null, { agree: number; disagree: number }>();
  for (const row of feedback) {
    const key = row.metricVersionId ?? null;
    const bucket = byVersion.get(key) ?? { agree: 0, disagree: 0 };
    if (row.verdict === "agree") bucket.agree += 1;
    else bucket.disagree += 1;
    byVersion.set(key, bucket);
  }
  return byVersion;
}

export class MetricCalibrationService {
  constructor(
    private readonly feedbackService: MetricFeedbackService,
    private readonly adaptiveMetricService: AdaptiveMetricService,
    private readonly recalculationStore: MetricRecalculationStore,
  ) {}

  async dashboard(projectId: string): Promise<{ metrics: MetricCalibrationEntry[] }> {
    const metrics: MetricCalibrationEntry[] = [];
    for (const metricName of LLM_JUDGE_METRIC_NAMES) {
      metrics.push(await this.buildEntry(projectId, metricName));
    }
    return { metrics };
  }

  async detail(
    projectId: string,
    metricName: string,
  ): Promise<MetricCalibrationDetail | null> {
    if (!isLlmJudgeMetric(metricName)) return null;

    const entry = await this.buildEntry(projectId, metricName);
    const feedback = await this.feedbackService.list({
      projectId,
      metricName,
      limit: 500,
    });
    const adaptive = await this.adaptiveMetricService.getOrCreate(projectId, metricName);
    const versions = await this.adaptiveMetricService.listVersions(adaptive.id);
    const versionStatsMap = buildVersionStats(feedback);
    const versionById = new Map(versions.map((version) => [version.id, version]));

    const versionStats = Array.from(versionStatsMap.entries()).map(([versionId, counts]) => {
      const version = versionId ? versionById.get(versionId) : undefined;
      const total = counts.agree + counts.disagree;
      return {
        versionId,
        version: version?.version ?? null,
        status: version?.status ?? null,
        agree: counts.agree,
        disagree: counts.disagree,
        agreementRate: agreementRate(counts.agree, total),
      };
    });

    const topDisagreements = feedback
      .filter((row) => row.verdict === "disagree" && row.qualitativeFeedback?.trim())
      .slice(0, 8)
      .map((row) => ({
        id: row.id,
        qualitativeFeedback: row.qualitativeFeedback!.trim(),
        automatedScore: row.automatedScore,
        suggestedScore: row.suggestedScore,
        createdAt: row.createdAt,
      }));

    return {
      ...entry,
      versionStats: versionStats.sort(
        (left, right) => (right.version ?? 0) - (left.version ?? 0),
      ),
      topDisagreements,
      versions: versions.map((version) => ({
        id: version.id,
        version: version.version,
        status: version.status,
        feedbackCount: version.feedbackCount,
        parentVersionId: version.parentVersionId,
        createdAt: version.createdAt,
        activatedAt: version.activatedAt,
      })),
    };
  }

  private async buildEntry(
    projectId: string,
    metricName: string,
  ): Promise<MetricCalibrationEntry> {
    const level = getMetricLevel(metricName)!;
    const summary = await this.feedbackService.summary(projectId, metricName);
    const adaptive = await this.adaptiveMetricService.getOrCreate(projectId, metricName);
    const versions = await this.adaptiveMetricService.listVersions(adaptive.id);
    const recalcRuns = await this.recalculationStore.list({ projectId, metricName, limit: 1 });

    return {
      metricName,
      level,
      feedbackTotal: summary.total,
      agree: summary.agree,
      disagree: summary.disagree,
      agreementRate: agreementRate(summary.agree, summary.total),
      readyForRetune: isReadyForRetune(summary),
      activeVersion: adaptive.activeVersion
        ? {
            id: adaptive.activeVersion.id,
            version: adaptive.activeVersion.version,
            activatedAt: adaptive.activeVersion.activatedAt,
          }
        : null,
      draftCount: versions.filter((version) => version.status === "draft").length,
      latestRecalculationStatus: recalcRuns[0]?.status ?? null,
    };
  }
}
