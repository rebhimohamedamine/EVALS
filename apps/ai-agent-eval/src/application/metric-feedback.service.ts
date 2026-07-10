import { v4 as uuidv4 } from "uuid";
import type {
  CreateMetricFeedbackInput,
  ListMetricFeedbackFilter,
  MetricFeedback,
  MetricFeedbackSummary,
} from "../domain/metric-feedback";
import type { MetricFeedbackStore } from "../infrastructure/persistence/metric-feedback.store";
import type { AdaptiveMetricService } from "./adaptive-metric.service";

export class MetricFeedbackService {
  constructor(
    private readonly store: MetricFeedbackStore,
    private readonly adaptiveMetricService?: AdaptiveMetricService,
  ) {}

  async submit(input: CreateMetricFeedbackInput): Promise<MetricFeedback> {
    let metricVersionId = input.metricVersionId ?? null;
    if (!metricVersionId && this.adaptiveMetricService) {
      const metric = await this.adaptiveMetricService.getOrCreate(
        input.projectId,
        input.metricName,
        input.reviewerId,
      );
      metricVersionId = metric.activeVersion?.id ?? null;
    }

    return this.store.create(
      uuidv4(),
      { ...input, metricVersionId },
      new Date().toISOString(),
    );
  }

  async list(filter: ListMetricFeedbackFilter): Promise<MetricFeedback[]> {
    return this.store.list(filter);
  }

  async summary(
    projectId: string,
    metricName: string,
  ): Promise<MetricFeedbackSummary> {
    return this.store.summary(projectId, metricName);
  }
}
