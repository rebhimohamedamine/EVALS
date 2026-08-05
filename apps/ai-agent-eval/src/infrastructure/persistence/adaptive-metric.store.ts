import { v4 as uuidv4 } from "uuid";
import type {
  AdaptiveMetric,
  AdaptiveMetricVersion,
  AdaptiveMetricWithActiveVersion,
  AdaptivePromptOverrides,
  CreateAdaptiveMetricVersionInput,
} from "../../domain/adaptive-metric";
import {
  BASE_RUBRIC_ID_BY_LEVEL,
  getDefaultCriteria,
  getMetricLevel,
  LLM_JUDGE_SYSTEM_PROMPT,
  type LlmJudgeMetricLevel,
} from "../../rubrics/llm-judge-seeds";
import type { AdaptiveMetricPromptPort } from "../../domain/ports/adaptive-metric-prompt.port";
import { readCollection, updateCollection } from "./json-file-store";
import { toJsonValue, sqlNull } from "./postgres-helpers";
import type postgres from "postgres";

const METRICS_FILE = "adaptive-metrics.json";
const VERSIONS_FILE = "adaptive-metric-versions.json";

type MetricRow = {
  id: string;
  project_id: string;
  name: string;
  level: LlmJudgeMetricLevel;
  base_rubric_id: string;
  created_at: Date;
  updated_at: Date;
};

type VersionRow = {
  id: string;
  metric_id: string;
  version: number;
  status: AdaptiveMetricVersion["status"];
  system_prompt: string;
  criteria_prompt: string;
  evaluation_method: AdaptiveMetricVersion["evaluationMethod"];
  evaluation_steps: AdaptiveMetricVersion["evaluationSteps"] | null;
  few_shot_examples: AdaptiveMetricVersion["fewShotExamples"];
  configuration: AdaptiveMetricVersion["configuration"] | null;
  parent_version_id: string | null;
  feedback_count: number;
  created_by: string;
  created_at: Date;
  activated_at: Date | null;
};

function rowToMetric(row: MetricRow): AdaptiveMetric {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    level: row.level,
    baseRubricId: row.base_rubric_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function rowToVersion(row: VersionRow): AdaptiveMetricVersion {
  return {
    id: row.id,
    metricId: row.metric_id,
    version: row.version,
    status: row.status,
    systemPrompt: row.system_prompt,
    criteriaPrompt: row.criteria_prompt,
    evaluationMethod: row.evaluation_method ?? "rubric",
    evaluationSteps: row.evaluation_steps ?? undefined,
    fewShotExamples: row.few_shot_examples ?? [],
    configuration: row.configuration ?? undefined,
    parentVersionId: row.parent_version_id,
    feedbackCount: row.feedback_count,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    activatedAt: row.activated_at?.toISOString() ?? null,
  };
}

function seedVersionInput(metricName: string, createdBy: string): CreateAdaptiveMetricVersionInput {
  return {
    systemPrompt: LLM_JUDGE_SYSTEM_PROMPT,
    criteriaPrompt: getDefaultCriteria(metricName),
    fewShotExamples: [],
    parentVersionId: null,
    createdBy,
  };
}

export class AdaptiveMetricStore implements AdaptiveMetricPromptPort {
  private initialized = false;

  constructor(private readonly sql?: postgres.Sql) {}

  private async initialize(): Promise<void> {
    if (this.initialized || !this.sql) return;

    await this.sql`
      CREATE TABLE IF NOT EXISTS adaptive_metrics (
        id              UUID        PRIMARY KEY,
        project_id      TEXT        NOT NULL,
        name            TEXT        NOT NULL,
        level           TEXT        NOT NULL CHECK (level IN ('span', 'trace', 'session')),
        base_rubric_id  TEXT        NOT NULL,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (project_id, name)
      )
    `;
    await this.sql`
      CREATE INDEX IF NOT EXISTS idx_adaptive_metrics_project
        ON adaptive_metrics (project_id, name)
    `;
    await this.sql`
      CREATE TABLE IF NOT EXISTS adaptive_metric_versions (
        id                  UUID        PRIMARY KEY,
        metric_id           UUID        NOT NULL REFERENCES adaptive_metrics(id) ON DELETE CASCADE,
        version             INTEGER     NOT NULL,
        status              TEXT        NOT NULL CHECK (status IN ('draft', 'active', 'archived')),
        system_prompt       TEXT        NOT NULL,
        criteria_prompt     TEXT        NOT NULL,
        few_shot_examples   JSONB       NOT NULL DEFAULT '[]',
        configuration       JSONB       NOT NULL DEFAULT '{}',
        parent_version_id   UUID        REFERENCES adaptive_metric_versions(id) ON DELETE SET NULL,
        feedback_count      INTEGER     NOT NULL DEFAULT 0,
        created_by          TEXT        NOT NULL,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        activated_at        TIMESTAMPTZ,
        UNIQUE (metric_id, version)
      )
    `;
    await this.sql`
      ALTER TABLE adaptive_metric_versions
        ADD COLUMN IF NOT EXISTS configuration JSONB NOT NULL DEFAULT '{}'
    `;
    await this.sql`
      ALTER TABLE adaptive_metric_versions
        ADD COLUMN IF NOT EXISTS evaluation_method TEXT NOT NULL DEFAULT 'rubric'
    `;
    await this.sql`
      ALTER TABLE adaptive_metric_versions
        ADD COLUMN IF NOT EXISTS evaluation_steps JSONB
    `;
    await this.sql`
      CREATE INDEX IF NOT EXISTS idx_adaptive_metric_versions_metric_status
        ON adaptive_metric_versions (metric_id, status)
    `;
    await this.sql`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_adaptive_metric_versions_one_active
        ON adaptive_metric_versions (metric_id)
        WHERE status = 'active'
    `;

    this.initialized = true;
  }

  async list(projectId: string): Promise<AdaptiveMetricWithActiveVersion[]> {
    await this.initialize();
    const metrics = await this.listMetrics(projectId);
    const results: AdaptiveMetricWithActiveVersion[] = [];
    for (const metric of metrics) {
      results.push({
        ...metric,
        activeVersion: await this.getActiveVersion(metric.id),
      });
    }
    return results;
  }

  async getOrCreate(
    projectId: string,
    metricName: string,
    createdBy = "system",
  ): Promise<AdaptiveMetricWithActiveVersion> {
    await this.initialize();
    const existing = await this.findByName(projectId, metricName);
    if (existing) {
      const activeVersion =
        (await this.getActiveVersion(existing.id)) ??
        (await this.createVersion(existing.id, seedVersionInput(metricName, createdBy), "active"));
      return { ...existing, activeVersion };
    }

    const level = getMetricLevel(metricName);
    if (!level) {
      throw new Error(`Unknown adaptive metric: ${metricName}`);
    }

    const metric = await this.createMetric({
      projectId,
      name: metricName,
      level,
      baseRubricId: BASE_RUBRIC_ID_BY_LEVEL[level],
    });
    const activeVersion = await this.createVersion(
      metric.id,
      seedVersionInput(metricName, createdBy),
      "active",
    );
    return { ...metric, activeVersion };
  }

  async resolvePromptOverrides(
    projectId: string,
    metricNames: readonly string[],
  ): Promise<AdaptivePromptOverrides> {
    await this.initialize();
    const criteriaByMetric: Record<string, string> = {};
    const versionIdsByMetric: Record<string, string> = {};
    const evaluationMethodByMetric: Record<string, AdaptiveMetricVersion["evaluationMethod"]> = {};
    const evaluationStepsByMetric: Record<string, string[] | undefined> = {};
    let systemPrompt: string | undefined;

    for (const metricName of metricNames) {
      const metric = await this.getOrCreate(projectId, metricName);
      const active = metric.activeVersion;
      if (!active) continue;
      criteriaByMetric[metricName] = active.criteriaPrompt;
      versionIdsByMetric[metricName] = active.id;
      evaluationMethodByMetric[metricName] = active.evaluationMethod;
      evaluationStepsByMetric[metricName] = active.evaluationSteps;
      systemPrompt ??= active.systemPrompt;
    }

    return {
      criteriaByMetric,
      systemPrompt,
      versionIdsByMetric,
      evaluationMethodByMetric,
      evaluationStepsByMetric,
    };
  }

  async listVersions(metricId: string): Promise<AdaptiveMetricVersion[]> {
    await this.initialize();
    if (!this.sql) {
      return (await readCollection<AdaptiveMetricVersion>(VERSIONS_FILE))
        .filter((version) => version.metricId === metricId)
        .sort((left, right) => right.version - left.version);
    }

    const rows = await this.sql<VersionRow[]>`
      SELECT *
      FROM adaptive_metric_versions
      WHERE metric_id = ${metricId}
      ORDER BY version DESC
    `;
    return rows.map(rowToVersion);
  }

  async getMetric(metricId: string): Promise<AdaptiveMetric | null> {
    await this.initialize();
    if (!this.sql) {
      return (
        (await readCollection<AdaptiveMetric>(METRICS_FILE)).find(
          (metric) => metric.id === metricId,
        ) ?? null
      );
    }

    const [row] = await this.sql<MetricRow[]>`
      SELECT * FROM adaptive_metrics WHERE id = ${metricId} LIMIT 1
    `;
    return row ? rowToMetric(row) : null;
  }

  async createVersion(
    metricId: string,
    input: CreateAdaptiveMetricVersionInput,
    status: AdaptiveMetricVersion["status"] = "draft",
  ): Promise<AdaptiveMetricVersion> {
    await this.initialize();
    const nextVersion = (await this.listVersions(metricId))[0]?.version ?? 0;
    const version: AdaptiveMetricVersion = {
      id: uuidv4(),
      metricId,
      version: nextVersion + 1,
      status,
      systemPrompt: input.systemPrompt,
      criteriaPrompt: input.criteriaPrompt,
      evaluationMethod: input.evaluationMethod ?? "rubric",
      evaluationSteps: input.evaluationSteps,
      fewShotExamples: input.fewShotExamples ?? [],
      configuration: input.configuration,
      parentVersionId: input.parentVersionId ?? null,
      feedbackCount: input.feedbackCount ?? 0,
      createdBy: input.createdBy,
      createdAt: new Date().toISOString(),
      activatedAt: status === "active" ? new Date().toISOString() : null,
    };

    if (!this.sql) {
      const rows = await readCollection<AdaptiveMetricVersion>(VERSIONS_FILE);
      const updated = rows.map((row) =>
        row.metricId === metricId && row.status === "active" && status === "active"
          ? { ...row, status: "archived" as const }
          : row,
      );
      updated.push(version);
      await updateCollection<AdaptiveMetricVersion>(VERSIONS_FILE, () => updated);
      return version;
    }

    if (status === "active") {
      await this.sql`
        UPDATE adaptive_metric_versions
        SET status = 'archived'
        WHERE metric_id = ${metricId} AND status = 'active'
      `;
    }

    await this.sql`
      INSERT INTO adaptive_metric_versions (
        id, metric_id, version, status, system_prompt, criteria_prompt,
        evaluation_method, evaluation_steps,
        few_shot_examples, configuration, parent_version_id, feedback_count, created_by,
        created_at, activated_at
      ) VALUES (
        ${version.id},
        ${version.metricId},
        ${version.version},
        ${version.status},
        ${version.systemPrompt},
        ${version.criteriaPrompt},
        ${version.evaluationMethod},
        ${version.evaluationSteps ? this.sql.json(toJsonValue(version.evaluationSteps)) : null},
        ${this.sql.json(toJsonValue(version.fewShotExamples))},
        ${this.sql.json(toJsonValue(version.configuration ?? {}))},
        ${sqlNull(version.parentVersionId)},
        ${version.feedbackCount},
        ${version.createdBy},
        ${version.createdAt},
        ${sqlNull(version.activatedAt)}
      )
    `;

    await this.sql`
      UPDATE adaptive_metrics
      SET updated_at = NOW()
      WHERE id = ${metricId}
    `;

    return version;
  }

  async activateVersion(metricId: string, versionId: string): Promise<AdaptiveMetricVersion> {
    await this.initialize();
    const versions = await this.listVersions(metricId);
    const target = versions.find((version) => version.id === versionId);
    if (!target) {
      throw new Error(`Adaptive metric version not found: ${versionId}`);
    }

    if (!this.sql) {
      await updateCollection<AdaptiveMetricVersion>(VERSIONS_FILE, (rows) =>
        rows.map((row) => {
          if (row.metricId !== metricId) return row;
          if (row.id === versionId) {
            return {
              ...row,
              status: "active" as const,
              activatedAt: new Date().toISOString(),
            };
          }
          if (row.status === "active") {
            return { ...row, status: "archived" as const };
          }
          return row;
        }),
      );
      const activated = (await this.listVersions(metricId)).find((row) => row.id === versionId);
      if (!activated) throw new Error("Failed to activate adaptive metric version");
      return activated;
    }

    await this.sql`
      UPDATE adaptive_metric_versions
      SET status = 'archived'
      WHERE metric_id = ${metricId} AND status = 'active'
    `;
    await this.sql`
      UPDATE adaptive_metric_versions
      SET status = 'active', activated_at = NOW()
      WHERE id = ${versionId} AND metric_id = ${metricId}
    `;
    const activated = await this.getVersion(versionId);
    if (!activated) throw new Error("Failed to activate adaptive metric version");
    return activated;
  }

  private async getVersion(versionId: string): Promise<AdaptiveMetricVersion | null> {
    if (!this.sql) {
      return (
        (await readCollection<AdaptiveMetricVersion>(VERSIONS_FILE)).find(
          (row) => row.id === versionId,
        ) ?? null
      );
    }
    const [row] = await this.sql<VersionRow[]>`
      SELECT * FROM adaptive_metric_versions WHERE id = ${versionId} LIMIT 1
    `;
    return row ? rowToVersion(row) : null;
  }

  private async listMetrics(projectId: string): Promise<AdaptiveMetric[]> {
    if (!this.sql) {
      return (await readCollection<AdaptiveMetric>(METRICS_FILE))
        .filter((metric) => metric.projectId === projectId)
        .sort((left, right) => left.name.localeCompare(right.name));
    }

    const rows = await this.sql<MetricRow[]>`
      SELECT * FROM adaptive_metrics
      WHERE project_id = ${projectId}
      ORDER BY name ASC
    `;
    return rows.map(rowToMetric);
  }

  private async findByName(
    projectId: string,
    name: string,
  ): Promise<AdaptiveMetric | null> {
    if (!this.sql) {
      return (
        (await readCollection<AdaptiveMetric>(METRICS_FILE)).find(
          (metric) => metric.projectId === projectId && metric.name === name,
        ) ?? null
      );
    }

    const [row] = await this.sql<MetricRow[]>`
      SELECT * FROM adaptive_metrics
      WHERE project_id = ${projectId} AND name = ${name}
      LIMIT 1
    `;
    return row ? rowToMetric(row) : null;
  }

  private async getActiveVersion(metricId: string): Promise<AdaptiveMetricVersion | null> {
    if (!this.sql) {
      return (
        (await readCollection<AdaptiveMetricVersion>(VERSIONS_FILE)).find(
          (version) => version.metricId === metricId && version.status === "active",
        ) ?? null
      );
    }

    const [row] = await this.sql<VersionRow[]>`
      SELECT *
      FROM adaptive_metric_versions
      WHERE metric_id = ${metricId} AND status = 'active'
      LIMIT 1
    `;
    return row ? rowToVersion(row) : null;
  }

  private async createMetric(params: {
    projectId: string;
    name: string;
    level: LlmJudgeMetricLevel;
    baseRubricId: string;
  }): Promise<AdaptiveMetric> {
    const now = new Date().toISOString();
    const metric: AdaptiveMetric = {
      id: uuidv4(),
      projectId: params.projectId,
      name: params.name,
      level: params.level,
      baseRubricId: params.baseRubricId,
      createdAt: now,
      updatedAt: now,
    };

    if (!this.sql) {
      await updateCollection<AdaptiveMetric>(METRICS_FILE, (rows) => [...rows, metric]);
      return metric;
    }

    await this.sql`
      INSERT INTO adaptive_metrics (
        id, project_id, name, level, base_rubric_id, created_at, updated_at
      ) VALUES (
        ${metric.id},
        ${metric.projectId},
        ${metric.name},
        ${metric.level},
        ${metric.baseRubricId},
        ${metric.createdAt},
        ${metric.updatedAt}
      )
    `;
    return metric;
  }
}
