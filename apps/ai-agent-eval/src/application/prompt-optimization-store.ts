import type postgres from "postgres";
import { toJsonValue } from "../infrastructure/persistence/postgres-helpers";
import type {
  CreatePromptOptimizationReportInput,
  PromptOptimizationReportSummary,
  StoredPromptOptimizationReport,
} from "../domain/prompt-optimization";

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function toSummary(
  report: StoredPromptOptimizationReport,
): PromptOptimizationReportSummary {
  return {
    id: report.id,
    projectId: report.projectId,
    label: report.label,
    algorithm: report.algorithm,
    bestId: report.bestId,
    goldenCount: report.goldenCount,
    baselineScore: report.baselineScore,
    bestScore: report.bestScore,
    createdAt: report.createdAt,
  };
}

export class PromptOptimizationStore {
  private reports = new Map<string, StoredPromptOptimizationReport>();
  private counter = 0;

  constructor(private readonly sql?: postgres.Sql) {}

  private clone(
    report: StoredPromptOptimizationReport,
  ): StoredPromptOptimizationReport {
    return structuredClone(report);
  }

  async create(
    input: CreatePromptOptimizationReportInput,
  ): Promise<StoredPromptOptimizationReport> {
    this.counter += 1;
    const id =
      input.optimizationId || `prompt-opt-${Date.now()}-${this.counter}`;
    const projectId = input.projectId?.trim() || "default";
    const label = input.label?.trim() || `${input.algorithm} run`;

    const goldenCount =
      input.scores[Object.keys(input.scores)[0] ?? ""]?.length ?? 0;
    const baselineScore = input.scores["candidate-0"]
      ? mean(input.scores["candidate-0"].map((score) => score.aggregate))
      : null;
    const bestScore = input.scores[input.bestId]
      ? mean(input.scores[input.bestId]!.map((score) => score.aggregate))
      : null;

    const report: StoredPromptOptimizationReport = {
      ...input,
      id,
      projectId,
      label,
      goldenCount,
      baselineScore,
      bestScore,
      createdAt: new Date().toISOString(),
    };

    if (!this.sql) {
      this.reports.set(id, this.clone(report));
      return this.clone(report);
    }

    await this.sql`
      INSERT INTO prompt_optimization_reports (
        id, project_id, label, algorithm, best_id, golden_count,
        baseline_score, best_score, payload, created_at
      ) VALUES (
        ${id}, ${projectId}, ${label}, ${input.algorithm}, ${input.bestId}, ${goldenCount},
        ${baselineScore}, ${bestScore}, ${this.sql.json(toJsonValue(report))}, ${report.createdAt}
      )
      ON CONFLICT (id) DO UPDATE SET
        label = EXCLUDED.label,
        payload = EXCLUDED.payload
    `;
    return this.clone(report);
  }

  // accessibleProjectIds restricts the "no explicit projectId" case to the
  // caller's own accessible projects (see AuthService.listAccessibleProjectIds)
  // instead of every project's reports. undefined = no restriction requested
  // (internal/system callers); null = identity is unrestricted.
  async list(
    projectId?: string,
    accessibleProjectIds?: string[] | null,
  ): Promise<PromptOptimizationReportSummary[]> {
    if (!this.sql) {
      return [...this.reports.values()]
        .filter((report) => {
          if (projectId) return report.projectId === projectId;
          if (accessibleProjectIds)
            return accessibleProjectIds.includes(report.projectId);
          return true;
        })
        .sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        )
        .map(toSummary);
    }

    if (accessibleProjectIds?.length === 0 && !projectId) {
      return [];
    }

    const rows = await this.sql<PromptOptimizationReportSummary[]>`
      SELECT
        id, project_id AS "projectId", label, algorithm, best_id AS "bestId",
        golden_count AS "goldenCount", baseline_score AS "baselineScore",
        best_score AS "bestScore", created_at AS "createdAt"
      FROM prompt_optimization_reports
      ${projectId ? this.sql`WHERE project_id = ${projectId}` : accessibleProjectIds ? this.sql`WHERE project_id = ANY(${accessibleProjectIds})` : this.sql``}
      ORDER BY created_at DESC
    `;
    return rows.map((row) => ({
      ...row,
      createdAt: new Date(row.createdAt).toISOString(),
    }));
  }

  async get(id: string): Promise<StoredPromptOptimizationReport | undefined> {
    if (!this.sql) {
      const report = this.reports.get(id);
      return report ? this.clone(report) : undefined;
    }

    const [row] = await this.sql<{ payload: StoredPromptOptimizationReport }[]>`
      SELECT payload FROM prompt_optimization_reports WHERE id = ${id} LIMIT 1
    `;
    return row ? this.clone(row.payload) : undefined;
  }
}
