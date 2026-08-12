import postgres from "postgres";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";
import type {
  ConversationDataset,
  ConversationDatasetId,
  ConversationExample,
  ConversationExampleId,
  ConversationTurn,
} from "../../domain/conversation-eval";
import { withDbRetry } from "./db-retry";

function toJsonValue(value: unknown): any {
  return JSON.parse(JSON.stringify(value ?? null));
}

const DATASET_VERSION_ID_KEY = "__datasetVersionId";

type DatasetRow = {
  id: string;
  project_id?: string | null;
  name: string;
  description: string;
  source_type?: string | null;
  source_metadata?: Record<string, unknown> | null;
  created_at: Date;
  updated_at: Date;
};

type ExampleRow = {
  id: string;
  dataset_id: string;
  turns: unknown;
  metadata: unknown;
  created_at: Date;
};

type ExampleCountRow = {
  dataset_id: string;
  example_count: number;
};

function parseTurns(raw: unknown): ConversationTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): ConversationTurn | null => {
      if (item == null || typeof item !== "object" || Array.isArray(item)) {
        return null;
      }
      const r = item as Record<string, unknown>;
      const input =
        typeof r["input"] === "string"
          ? r["input"]
          : typeof r["userMessage"] === "string"
            ? r["userMessage"]
            : "";
      const groundTruth =
        typeof r["groundTruth"] === "string"
          ? r["groundTruth"]
          : typeof r["goldenResponse"] === "string"
            ? r["goldenResponse"]
            : "";
      if (!input || !groundTruth) return null;
      const metadata =
        r["metadata"] != null &&
        typeof r["metadata"] === "object" &&
        !Array.isArray(r["metadata"])
          ? (r["metadata"] as Record<string, unknown>)
          : undefined;
      return {
        input,
        groundTruth,
        output: r["output"] ?? null,
        ...(metadata ? { metadata } : {}),
      };
    })
    .filter((x): x is ConversationTurn => x !== null);
}

function parseMetadata(raw: unknown): Record<string, unknown> {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as Record<string, unknown>;
}

function rowToDataset(row: DatasetRow): ConversationDataset {
  return {
    id: row.id as ConversationDatasetId,
    projectId: row.project_id?.trim() || "default",
    name: row.name,
    description: row.description,
    sourceType:
      row.source_type === "synthetic" || row.source_type === "benchmark"
        ? row.source_type
        : "manual",
    sourceMetadata: row.source_metadata ?? {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToExample(row: ExampleRow): ConversationExample {
  const metadata = parseMetadata(row.metadata);
  const rawVersionId = metadata[DATASET_VERSION_ID_KEY];
  return {
    id: row.id as ConversationExampleId,
    datasetId: row.dataset_id as ConversationDatasetId,
    versionId: typeof rawVersionId === "string" ? rawVersionId : null,
    turns: parseTurns(row.turns),
    metadata,
    createdAt: row.created_at,
  };
}

export class PostgresConversationDatasetRepository
  implements ConversationDatasetRepository
{
  private supportsProjectId: boolean | null = null;

  constructor(private readonly sql: postgres.Sql) {}

  private async hasProjectIdColumn(): Promise<boolean> {
    if (this.supportsProjectId !== null) return this.supportsProjectId;
    try {
      const rows = await this.sql<{ exists: boolean }[]>`
        SELECT EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'conversation_datasets'
            AND column_name = 'project_id'
        ) AS exists
      `;
      this.supportsProjectId = Boolean(rows[0]?.exists);
    } catch {
      this.supportsProjectId = false;
    }
    return this.supportsProjectId;
  }

  async saveDataset(dataset: ConversationDataset): Promise<void> {
    await withDbRetry("saving conversation dataset", async () => {
      if (await this.hasProjectIdColumn()) {
        await this.sql`
          INSERT INTO conversation_datasets (id, project_id, name, description, source_type, source_metadata, created_at, updated_at)
          VALUES (${dataset.id}, ${dataset.projectId}, ${dataset.name}, ${dataset.description}, ${dataset.sourceType}, ${this.sql.json(toJsonValue(dataset.sourceMetadata ?? {}))}, ${dataset.createdAt}, ${dataset.updatedAt})
          ON CONFLICT (id) DO UPDATE SET
            project_id = EXCLUDED.project_id,
            name = EXCLUDED.name,
            description = EXCLUDED.description,
            source_type = EXCLUDED.source_type,
            source_metadata = EXCLUDED.source_metadata,
            updated_at = EXCLUDED.updated_at
        `;
      } else {
        await this.sql`
          INSERT INTO conversation_datasets (id, name, description, source_type, source_metadata, created_at, updated_at)
          VALUES (${dataset.id}, ${dataset.name}, ${dataset.description}, ${dataset.sourceType}, ${this.sql.json(toJsonValue(dataset.sourceMetadata ?? {}))}, ${dataset.createdAt}, ${dataset.updatedAt})
          ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name,
            description = EXCLUDED.description,
            source_type = EXCLUDED.source_type,
            source_metadata = EXCLUDED.source_metadata,
            updated_at = EXCLUDED.updated_at
        `;
      }
    });
  }

  async findDatasetById(
    id: ConversationDatasetId,
  ): Promise<ConversationDataset | null> {
    return withDbRetry("loading conversation dataset", async () => {
      const rows = await this.sql<DatasetRow[]>`
        SELECT * FROM conversation_datasets WHERE id = ${id}
      `;
      return rows[0] ? rowToDataset(rows[0]) : null;
    });
  }

  async listDatasets(
    projectId?: string,
    accessibleProjectIds?: string[] | null,
  ): Promise<ConversationDataset[]> {
    return withDbRetry("listing conversation datasets", async () => {
      let rows: DatasetRow[];
      if (projectId) {
        if (await this.hasProjectIdColumn()) {
          rows = await this.sql<DatasetRow[]>`
            SELECT * FROM conversation_datasets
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
            SELECT * FROM conversation_datasets
            WHERE project_id = ANY(${accessibleProjectIds})
            ORDER BY created_at DESC
          `;
        }
      } else {
        rows = await this.sql<DatasetRow[]>`
          SELECT * FROM conversation_datasets ORDER BY created_at DESC
        `;
      }
      return rows.map(rowToDataset);
    });
  }

  async listExampleCounts(): Promise<Map<ConversationDatasetId, number>> {
    return withDbRetry("counting conversation examples", async () => {
      const rows = await this.sql<ExampleCountRow[]>`
        SELECT dataset_id, COUNT(*)::int AS example_count
        FROM conversation_examples
        GROUP BY dataset_id
      `;
      return new Map(
        rows.map((row) => [
          row.dataset_id as ConversationDatasetId,
          row.example_count,
        ]),
      );
    });
  }

  async saveExamples(examples: ConversationExample[]): Promise<void> {
    if (examples.length === 0) return;
    await withDbRetry("saving conversation examples", async () => {
      for (const example of examples) {
        await this.sql`
          INSERT INTO conversation_examples (id, dataset_id, turns, metadata, created_at)
          VALUES (
            ${example.id},
            ${example.datasetId},
            ${this.sql.json(toJsonValue(example.turns))},
            ${this.sql.json(
              toJsonValue({
                ...(example.metadata ?? {}),
                ...(example.versionId
                  ? { [DATASET_VERSION_ID_KEY]: example.versionId }
                  : {}),
              }),
            )},
            ${example.createdAt}
          )
          ON CONFLICT (id) DO NOTHING
        `;
      }
    });
  }

  async listExamples(
    datasetId: ConversationDatasetId,
  ): Promise<ConversationExample[]> {
    return withDbRetry("listing conversation examples", async () => {
      const rows = await this.sql<ExampleRow[]>`
        SELECT * FROM conversation_examples WHERE dataset_id = ${datasetId} ORDER BY created_at ASC
      `;
      return rows.map(rowToExample);
    });
  }

  async findExampleById(
    id: ConversationExampleId,
  ): Promise<ConversationExample | null> {
    return withDbRetry("loading conversation example", async () => {
      const rows = await this.sql<ExampleRow[]>`
        SELECT * FROM conversation_examples WHERE id = ${id}
      `;
      return rows[0] ? rowToExample(rows[0]) : null;
    });
  }
}
