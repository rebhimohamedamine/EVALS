import type {
  AdaptiveMetricVersion,
  AdaptiveMetricWithActiveVersion,
  CreateAdaptiveMetricVersionInput,
} from "../domain/adaptive-metric";
import type { AdaptiveMetricStore } from "../infrastructure/persistence/adaptive-metric.store";

export class AdaptiveMetricService {
  constructor(private readonly store: AdaptiveMetricStore) {}

  list(projectId: string): Promise<AdaptiveMetricWithActiveVersion[]> {
    return this.store.list(projectId);
  }

  getOrCreate(
    projectId: string,
    metricName: string,
    createdBy?: string,
  ): Promise<AdaptiveMetricWithActiveVersion> {
    return this.store.getOrCreate(projectId, metricName, createdBy);
  }

  listVersions(metricId: string): Promise<AdaptiveMetricVersion[]> {
    return this.store.listVersions(metricId);
  }

  getMetric(metricId: string) {
    return this.store.getMetric(metricId);
  }

  createVersion(
    metricId: string,
    input: Omit<CreateAdaptiveMetricVersionInput, "createdBy">,
    createdBy: string,
  ): Promise<AdaptiveMetricVersion> {
    return this.store.createVersion(metricId, { ...input, createdBy });
  }

  activateVersion(metricId: string, versionId: string): Promise<AdaptiveMetricVersion> {
    return this.store.activateVersion(metricId, versionId);
  }

  resolvePromptOverrides(projectId: string, metricNames: readonly string[]) {
    return this.store.resolvePromptOverrides(projectId, metricNames);
  }
}
