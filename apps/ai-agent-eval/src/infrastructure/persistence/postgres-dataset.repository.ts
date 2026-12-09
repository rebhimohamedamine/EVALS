import postgres from "postgres";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import type {
  Dataset,
  DatasetId,
  DatasetExample,
  DatasetExampleId,
} from "../../domain/evaluation";
import type { DatasetVersionRecord } from "../../domain/dataset-version-record";
import { withDbRetry } from "./db-retry";

function toJsonValue(value: unknown): postgres.JSONValue {
  return JSON.parse(JSON.stringify(value ?? null));
}

type DatasetRow = {
  id: string;
  project_id?: string | null;
  name: string;
  description: string;
  source_type?: string | null;
  source_metadata?: Record<string, unknown> | null;
  current_version_id?: string | null;
  created_at: Date;
  updated_at: Date;
};

type ExampleRow = {
  id: string;
  dataset_id: string;
  version_id?: string | null;
  input: string;
  output?: unknown | null;
  context: string | null;
  golden_output: string;
  metadata: Record<string, unknown>;
  created_at: Date;
};

type ExampleCountRow = {
  dataset_id: string;
  example_count: number;
};

type VersionRow = {
  id: string;
  dataset_id: string;
  version_number: number;
  label: string;
  example_count: number;
  created_at: Date;
};

function rowToDataset(row: DatasetRow): Dataset {
  return {
    id: row.id as DatasetId,
    projectId: row.project_id?.trim() || "default",
    name: row.name,
    description: row.description,
    sourceType:
      row.source_type === "synthetic" || row.source_type === "benchmark"
        ? row.source_type
        : "manual",
    sourceMetadata: row.source_metadata ?? {},
    currentVersionId: row.current_version_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToExample(row: ExampleRow): DatasetExample {
  return {
    id: row.id as DatasetExampleId,
    datasetId: row.dataset_id as DatasetId,
    versionId: row.version_id ?? null,
    input: row.input,
    output: row.output ?? null,
    context: row.context,
    goldenOutput: row.golden_output,
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
  };
}

export class PostgresDatasetRepository implements DatasetRepository {
  private supportsProjectId: boolean | null = null;
  private supportsDatasetSourceColumns: boolean | null = null;
  private supportsExampleVersionColumns: boolean | null = null;

  constructor(private readonly sql: postgres.Sql) {}

  private async hasProjectIdColumn(): Promise<boolean> {
    if (this.supportsProjectId !== null) return this.supportsProjectId;
    try {
      const rows = await this.sql<{ exists: boolean }[]>`
        SELECT EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'eval_datasets'
            AND column_name = 'project_id'
        ) AS exists
      `;
      this.supportsProjectId = Boolean(rows[0]?.exists);
    } catch {
      this.supportsProjectId = false;
    }
    return this.supportsProjectId;
  }

  private async hasDatasetSourceColumns(): Promise<boolean> {
    if (this.supportsDatasetSourceColumns !== null) return this.supportsDatasetSourceColumns;
    try {
      const rows = await this.sql<{ count: number }[]>`
        SELECT COUNT(*)::int AS count
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'eval_datasets'
          AND column_name IN ('source_type', 'source_metadata', 'current_version_id')
      `;
      this.supportsDatasetSourceColumns = (rows[0]?.count ?? 0) === 3;
    } catch {
      this.supportsDatasetSourceColumns = false;
    }
    return this.supportsDatasetSourceColumns;
  }

  private async hasExampleVersionColumns(): Promise<boolean> {
    if (this.supportsExampleVersionColumns !== null) return this.supportsExampleVersionColumns;
    try {
      const rows = await this.sql<{ count: number }[]>`
        SELECT COUNT(*)::int AS count
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'eval_dataset_examples'
          AND column_name IN ('version_id', 'output')
      `;
      this.supportsExampleVersionColumns = (rows[0]?.count ?? 0) === 2;
    } catch {
      this.supportsExampleVersionColumns = false;
    }
    return this.supportsExampleVersionColumns;
  }

  async saveDataset(dataset: Dataset): Promise<void> {
    await withDbRetry("saving dataset", async () => {
      if ((await this.hasProjectIdColumn()) && (await this.hasDatasetSourceColumns())) {
        await this.sql`
          INSERT INTO eval_datasets (id, project_id, name, description, source_type, source_metadata, current_version_id, created_at, updated_at)
          VALUES (${dataset.id}, ${dataset.projectId}, ${dataset.name}, ${dataset.description}, ${dataset.sourceType}, ${this.sql.json(toJsonValue(dataset.sourceMetadata ?? {}))}, ${dataset.currentVersionId}, ${dataset.createdAt}, ${dataset.updatedAt})
          ON CONFLICT (id) DO UPDATE SET
            project_id = EXCLUDED.project_id,
            name = EXCLUDED.name,
            description = EXCLUDED.description,
            source_type = EXCLUDED.source_type,
            source_metadata = EXCLUDED.source_metadata,
            current_version_id = EXCLUDED.current_version_id,
            updated_at = EXCLUDED.updated_at
        `;
      } else if (await this.hasProjectIdColumn()) {
        await this.sql`
          INSERT INTO eval_datasets (id, project_id, name, description, created_at, updated_at)
          VALUES (${dataset.id}, ${dataset.projectId}, ${dataset.name}, ${dataset.description}, ${dataset.createdAt}, ${dataset.updatedAt})
          ON CONFLICT (id) DO UPDATE SET
            project_id = EXCLUDED.project_id,
            name = EXCLUDED.name,
            description = EXCLUDED.description,
            updated_at = EXCLUDED.updated_at
        `;
      } else {
        await this.sql`
          INSERT INTO eval_datasets (id, name, description, created_at, updated_at)
          VALUES (${dataset.id}, ${dataset.name}, ${dataset.description}, ${dataset.createdAt}, ${dataset.updatedAt})
          ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, updated_at = EXCLUDED.updated_at
        `;
      }
    });
  }

  async findDatasetById(id: DatasetId): Promise<Dataset | null> {
    return withDbRetry("loading dataset", async () => {
      const rows = await this.sql<DatasetRow[]>`
        SELECT * FROM eval_datasets WHERE id = ${id}
      `;
      return rows[0] ? rowToDataset(rows[0]) : null;
    });
  }

  async listDatasets(projectId?: string, accessibleProjectIds?: string[] | null): Promise<Dataset[]> {
    return withDbRetry("listing datasets", async () => {
      let rows: DatasetRow[];
      if (projectId) {
        if (await this.hasProjectIdColumn()) {
          rows = await this.sql<DatasetRow[]>`
            SELECT * FROM eval_datasets
            WHERE project_id = ${projectId}
            ORDER BY created_at DESC
          `;
        } else {
          rows = [];
        }
      } else if (accessibleProjectIds) {
        if (accessibleProjectIds.length === 0 || !(await this.hasProjectIdColumn())) {
          rows = [];
        } else {
          rows = await this.sql<DatasetRow[]>`
            SELECT * FROM eval_datasets
            WHERE project_id = ANY(${accessibleProjectIds})
            ORDER BY created_at DESC
          `;
        }
      } else {
        rows = await this.sql<DatasetRow[]>`
          SELECT * FROM eval_datasets ORDER BY created_at DESC
        `;
      }
      return rows.map(rowToDataset);
    });
  }

  async listExampleCounts(
    datasetIds?: DatasetId[],
  ): Promise<Map<DatasetId, number>> {
    return withDbRetry("counting dataset examples", async () => {
      const ids =
        datasetIds && datasetIds.length > 0
          ? Array.from(new Set(datasetIds.map((id) => String(id))))
          : null;
      const rows = ids
        ? await this.sql<ExampleCountRow[]>`
            SELECT dataset_id, COUNT(*)::int AS example_count
            FROM eval_dataset_examples
            WHERE dataset_id = ANY(${ids})
            GROUP BY dataset_id
          `
        : await this.sql<ExampleCountRow[]>`
            SELECT dataset_id, COUNT(*)::int AS example_count
            FROM eval_dataset_examples
            GROUP BY dataset_id
          `;
      return new Map(
        rows.map((row) => [
          row.dataset_id as DatasetId,
          row.example_count,
        ]),
      );
    });
  }

  async saveExamples(examples: DatasetExample[]): Promise<void> {
    if (examples.length === 0) return;
    await withDbRetry("saving dataset examples", async () => {
      for (const ex of examples) {
        if (await this.hasExampleVersionColumns()) {
          await this.sql`
            INSERT INTO eval_dataset_examples (id, dataset_id, version_id, input, output, context, golden_output, metadata, created_at)
            VALUES (${ex.id}, ${ex.datasetId}, ${ex.versionId}, ${ex.input}, ${this.sql.json(toJsonValue(ex.output ?? null))}, ${ex.context ?? null}, ${ex.goldenOutput}, ${this.sql.json(toJsonValue(ex.metadata ?? {}))}, ${ex.createdAt})
            ON CONFLICT (id) DO UPDATE SET
              version_id = EXCLUDED.version_id,
              input = EXCLUDED.input,
              output = EXCLUDED.output,
              context = EXCLUDED.context,
              golden_output = EXCLUDED.golden_output,
              metadata = EXCLUDED.metadata
          `;
        } else {
          await this.sql`
            INSERT INTO eval_dataset_examples (id, dataset_id, input, context, golden_output, metadata, created_at)
            VALUES (${ex.id}, ${ex.datasetId}, ${ex.input}, ${ex.context ?? null}, ${ex.goldenOutput}, ${this.sql.json(toJsonValue(ex.metadata ?? {}))}, ${ex.createdAt})
            ON CONFLICT (id) DO NOTHING
          `;
        }
      }
    });
  }

  async listExamples(
    datasetId: DatasetId,
    exampleIds?: DatasetExampleId[],
  ): Promise<DatasetExample[]> {
    return withDbRetry("listing dataset examples", async () => {
      const rows =
        exampleIds && exampleIds.length > 0
          ? await this.sql<ExampleRow[]>`
              SELECT * FROM eval_dataset_examples
              WHERE dataset_id = ${datasetId} AND id = ANY(${exampleIds})
              ORDER BY created_at ASC
            `
          : await this.sql<ExampleRow[]>`
              SELECT * FROM eval_dataset_examples WHERE dataset_id = ${datasetId} ORDER BY created_at ASC
            `;
      return rows.map(rowToExample);
    });
  }

  async listExampleIds(datasetId: DatasetId): Promise<DatasetExampleId[]> {
    return withDbRetry("listing dataset example ids", async () => {
      const rows = await this.sql<{ id: string }[]>`
        SELECT id FROM eval_dataset_examples WHERE dataset_id = ${datasetId}
      `;
      return rows.map((row) => row.id as DatasetExampleId);
    });
  }

  async deleteExamplesByVersionId(
    datasetId: DatasetId,
    versionId: string,
  ): Promise<number> {
    return withDbRetry("deleting dataset examples by version", async () => {
      if (!(await this.hasExampleVersionColumns())) {
        return 0;
      }
      const rows = await this.sql<{ id: string }[]>`
        DELETE FROM eval_dataset_examples
        WHERE dataset_id = ${datasetId} AND version_id = ${versionId}
        RETURNING id
      `;
      return rows.length;
    });
  }

  async findExampleById(id: DatasetExampleId): Promise<DatasetExample | null> {
    return withDbRetry("loading dataset example", async () => {
      const rows = await this.sql<ExampleRow[]>`
        SELECT * FROM eval_dataset_examples WHERE id = ${id}
      `;
      return rows[0] ? rowToExample(rows[0]) : null;
    });
  }

  async saveVersion(version: DatasetVersionRecord): Promise<void> {
    await withDbRetry("saving dataset version", async () => {
      await this.sql`
        INSERT INTO eval_dataset_versions (
          id, dataset_id, version_number, label, example_count, created_at
        )
        VALUES (
          ${version.id},
          ${version.datasetId},
          ${version.versionNumber},
          ${version.label},
          ${version.exampleCount},
          ${version.createdAt}
        )
        ON CONFLICT (id) DO UPDATE SET
          label = EXCLUDED.label,
          example_count = EXCLUDED.example_count
      `;
    });
  }

  async listVersions(datasetId: DatasetId): Promise<DatasetVersionRecord[]> {
    return withDbRetry("listing dataset versions", async () => {
      const rows = await this.sql<VersionRow[]>`
        SELECT * FROM eval_dataset_versions
        WHERE dataset_id = ${datasetId}
        ORDER BY version_number ASC
      `;
      return rows.map((row) => ({
        id: row.id,
        datasetId: row.dataset_id as DatasetId,
        versionNumber: row.version_number,
        label: row.label,
        exampleCount: row.example_count,
        createdAt: row.created_at,
      }));
    });
  }

  async countExamplesByVersionId(datasetId: DatasetId, versionId: string): Promise<number> {
    return withDbRetry("counting dataset examples by version", async () => {
      if (!(await this.hasExampleVersionColumns())) {
        return 0;
      }
      const rows = await this.sql<{ count: number }[]>`
        SELECT COUNT(*)::int AS count
        FROM eval_dataset_examples
        WHERE dataset_id = ${datasetId} AND version_id = ${versionId}
      `;
      return rows[0]?.count ?? 0;
    });
  }
}
