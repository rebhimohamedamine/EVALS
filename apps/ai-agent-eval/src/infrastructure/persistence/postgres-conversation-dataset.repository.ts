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

type DatasetRow = {
  id: string;
  project_id?: string | null;
  name: string;
  description: string;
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

function parseTurns(raw: unknown): ConversationTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): ConversationTurn | null => {
      if (item == null || typeof item !== "object" || Array.isArray(item)) {
        return null;
      }
      const r = item as Record<string, unknown>;
      const userMessage =
        typeof r["userMessage"] === "string" ? r["userMessage"] : "";
      const goldenResponse =
        typeof r["goldenResponse"] === "string" ? r["goldenResponse"] : null;
      if (!userMessage) return null;
      return {
        userMessage,
        goldenResponse,
      };
    })
    .filter((x): x is ConversationTurn => x !== null);
}

function parseMetadata(raw: unknown): Record<string, string> {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

function rowToDataset(row: DatasetRow): ConversationDataset {
  return {
    id: row.id as ConversationDatasetId,
    projectId: row.project_id?.trim() || "default",
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToExample(row: ExampleRow): ConversationExample {
  return {
    id: row.id as ConversationExampleId,
    datasetId: row.dataset_id as ConversationDatasetId,
    turns: parseTurns(row.turns),
    metadata: parseMetadata(row.metadata),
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
          INSERT INTO conversation_datasets (id, project_id, name, description, created_at, updated_at)
          VALUES (${dataset.id}, ${dataset.projectId}, ${dataset.name}, ${dataset.description}, ${dataset.createdAt}, ${dataset.updatedAt})
          ON CONFLICT (id) DO UPDATE SET
            project_id = EXCLUDED.project_id,
            name = EXCLUDED.name,
            description = EXCLUDED.description,
            updated_at = EXCLUDED.updated_at
        `;
      } else {
        await this.sql`
          INSERT INTO conversation_datasets (id, name, description, created_at, updated_at)
          VALUES (${dataset.id}, ${dataset.name}, ${dataset.description}, ${dataset.createdAt}, ${dataset.updatedAt})
          ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name,
            description = EXCLUDED.description,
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

  async listDatasets(projectId?: string): Promise<ConversationDataset[]> {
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
      } else {
        rows = await this.sql<DatasetRow[]>`
          SELECT * FROM conversation_datasets ORDER BY created_at DESC
        `;
      }
      return rows.map(rowToDataset);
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
            ${this.sql.json(example.turns)},
            ${this.sql.json(example.metadata ?? {})},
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
