import type { AdaptiveMetricVersion } from "../../domain/adaptive-metric";
import { isReadyForRetune } from "../../domain/metric-retune";
import type { MetricRetuneProposal } from "../../domain/metric-retune";
import type { AdaptiveMetricService } from "../adaptive-metric.service";
import type { MetricFeedbackService } from "../metric-feedback.service";
import { MetricRetuner } from "../metric-retuner";

export class RetuneNotReadyError extends Error {
  constructor(metricName: string) {
    super(
      `Metric "${metricName}" is not ready for retune. Need at least 5 feedback items with both agree and disagree verdicts.`,
    );
    this.name = "RetuneNotReadyError";
  }
}

export class RetuneMissingActiveVersionError extends Error {
  constructor(metricName: string) {
    super(`Metric "${metricName}" has no active version to retune from.`);
    this.name = "RetuneMissingActiveVersionError";
  }
}

export type RetuneAdaptiveMetricResult = {
  metricId: string;
  metricName: string;
  previousVersion: AdaptiveMetricVersion;
  draftVersion: AdaptiveMetricVersion;
  proposal: MetricRetuneProposal;
};

export class RetuneAdaptiveMetricUseCase {
  constructor(
    private readonly feedbackService: MetricFeedbackService,
    private readonly adaptiveMetricService: AdaptiveMetricService,
    private readonly retuner: MetricRetuner = new MetricRetuner(),
  ) {}

  async execute(params: {
    projectId: string;
    metricName: string;
    createdBy: string;
  }): Promise<RetuneAdaptiveMetricResult> {
    const summary = await this.feedbackService.summary(
      params.projectId,
      params.metricName,
    );
    if (!isReadyForRetune(summary)) {
      throw new RetuneNotReadyError(params.metricName);
    }

    const metric = await this.adaptiveMetricService.getOrCreate(
      params.projectId,
      params.metricName,
      params.createdBy,
    );
    const activeVersion = metric.activeVersion;
    if (!activeVersion) {
      throw new RetuneMissingActiveVersionError(params.metricName);
    }

    const feedback = await this.feedbackService.list({
      projectId: params.projectId,
      metricName: params.metricName,
      limit: 500,
    });

    const proposal = await this.retuner.propose({
      metricName: params.metricName,
      activeVersion,
      feedback,
    });

    const draftVersion = await this.adaptiveMetricService.createVersion(
      metric.id,
      {
        systemPrompt: proposal.systemPrompt,
        criteriaPrompt: proposal.criteriaPrompt,
        evaluationMethod: activeVersion.evaluationMethod,
        evaluationSteps: proposal.evaluationSteps,
        fewShotExamples: proposal.fewShotExamples,
        parentVersionId: activeVersion.id,
        feedbackCount: feedback.length,
      },
      params.createdBy,
    );

    return {
      metricId: metric.id,
      metricName: params.metricName,
      previousVersion: activeVersion,
      draftVersion,
      proposal,
    };
  }
}
