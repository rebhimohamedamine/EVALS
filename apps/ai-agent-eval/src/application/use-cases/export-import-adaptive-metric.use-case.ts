import type { AdaptiveMetricExport, ImportAdaptiveMetricInput } from "../../domain/metric-calibration";
import type { AdaptiveMetricService } from "../adaptive-metric.service";
import { getMetricLevel } from "../../rubrics/llm-judge-seeds";

export class ImportAdaptiveMetricUseCase {
  constructor(private readonly adaptiveMetricService: AdaptiveMetricService) {}

  async execute(params: {
    projectId: string;
    input: ImportAdaptiveMetricInput;
    createdBy: string;
  }) {
    const payload = params.input.export;
    const level = getMetricLevel(payload.metricName);
    if (!level || level !== payload.level) {
      throw new Error(`Metric level mismatch for import: ${payload.metricName}`);
    }

    const metric = await this.adaptiveMetricService.getOrCreate(
      params.projectId,
      payload.metricName,
      params.createdBy,
    );

    const existingVersions = await this.adaptiveMetricService.listVersions(metric.id);
    const importedVersions = [];

    for (const version of payload.versions) {
      const created = await this.adaptiveMetricService.createVersion(
        metric.id,
        {
          systemPrompt: version.systemPrompt,
          criteriaPrompt: version.criteriaPrompt,
          fewShotExamples: version.fewShotExamples as never,
          parentVersionId: null,
          feedbackCount: version.feedbackCount,
        },
        params.createdBy,
      );
      importedVersions.push(created);
    }

    let activated = metric.activeVersion;
    if (params.input.activateLatest && importedVersions.length > 0) {
      const latest = importedVersions[importedVersions.length - 1]!;
      activated = await this.adaptiveMetricService.activateVersion(metric.id, latest.id);
    }

    return {
      metricId: metric.id,
      metricName: payload.metricName,
      importedVersionCount: importedVersions.length,
      skippedExistingVersions: existingVersions.length,
      activeVersion: activated,
    };
  }
}

export class ExportAdaptiveMetricUseCase {
  constructor(private readonly adaptiveMetricService: AdaptiveMetricService) {}

  async execute(projectId: string, metricName: string): Promise<AdaptiveMetricExport> {
    const metric = await this.adaptiveMetricService.getOrCreate(projectId, metricName);
    const versions = await this.adaptiveMetricService.listVersions(metric.id);

    return {
      exportedAt: new Date().toISOString(),
      sourceProjectId: projectId,
      metricName: metric.name,
      level: metric.level,
      baseRubricId: metric.baseRubricId,
      versions: versions.map((version) => ({
        version: version.version,
        status: version.status,
        systemPrompt: version.systemPrompt,
        criteriaPrompt: version.criteriaPrompt,
        fewShotExamples: version.fewShotExamples,
        feedbackCount: version.feedbackCount,
      })),
    };
  }
}
