import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type postgres from "postgres";
import { v4 as uuidv4 } from "uuid";
import type {
  LLMJudgeCredentials,
  LLMJudgeIntegration,
  LLMJudgeIntegrationConfig,
  LLMJudgeProvider,
  LLMMetricEvaluationRun,
} from "../../domain/llm-judge-integration";
import { readCollection, updateCollection } from "./json-file-store";

const INTEGRATIONS_FILE = "llm-judge-integrations.json";
const RUNS_FILE = "llm-metric-evaluation-runs.json";

type StoredIntegration = Omit<
  LLMJudgeIntegration,
  "isDefault" | "hasApiKey" | "hasServiceAccount"
> & {
  encryptedCredentials: string | null;
  isDefault: boolean;
};

function keyFromEnvironment(): Buffer {
  const raw = process.env["QWERY_EVAL_CREDENTIALS_KEY"]?.trim();
  if (!raw) {
    throw new Error(
      "QWERY_EVAL_CREDENTIALS_KEY is required to store LLM integration credentials.",
    );
  }
  try {
    const decoded = Buffer.from(raw, "base64");
    if (decoded.length === 32) return decoded;
  } catch {
    // Fall through to passphrase derivation.
  }
  return createHash("sha256").update(raw, "utf8").digest();
}

function aad(projectId: string, id: string, provider: LLMJudgeProvider): Buffer {
  return Buffer.from(`${projectId}:${id}:${provider}`, "utf8");
}

export function encryptJudgeCredentials(
  credentials: LLMJudgeCredentials,
  context: { projectId: string; id: string; provider: LLMJudgeProvider },
): string | null {
  if (!credentials.apiKey && !credentials.serviceAccountJson) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFromEnvironment(), iv);
  cipher.setAAD(aad(context.projectId, context.id, context.provider));
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(credentials), "utf8"),
    cipher.final(),
  ]);
  return JSON.stringify({
    v: 1,
    kid: process.env["QWERY_EVAL_CREDENTIALS_KEY_ID"] ?? "primary",
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: encrypted.toString("base64"),
  });
}

export function decryptJudgeCredentials(
  value: string | null,
  context: { projectId: string; id: string; provider: LLMJudgeProvider },
): LLMJudgeCredentials {
  if (!value) return {};
  const envelope = JSON.parse(value) as {
    v: number;
    iv: string;
    tag: string;
    ciphertext: string;
  };
  if (envelope.v !== 1) throw new Error("Unsupported credential envelope version.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    keyFromEnvironment(),
    Buffer.from(envelope.iv, "base64"),
  );
  decipher.setAAD(aad(context.projectId, context.id, context.provider));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
  return JSON.parse(
    Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8"),
  ) as LLMJudgeCredentials;
}

function publicIntegration(row: StoredIntegration): LLMJudgeIntegration {
  let credentials: LLMJudgeCredentials = {};
  if (row.encryptedCredentials) {
    credentials = decryptJudgeCredentials(row.encryptedCredentials, row);
  }
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    provider: row.provider,
    config: row.config,
    enabled: row.enabled,
    isDefault: row.isDefault,
    hasApiKey: Boolean(credentials.apiKey),
    hasServiceAccount: Boolean(credentials.serviceAccountJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class LLMJudgeIntegrationStore {
  private initialized = false;

  constructor(private readonly sql?: postgres.Sql) {}

  private async initialize(): Promise<void> {
    if (this.initialized || !this.sql) return;
    await this.sql`
      CREATE TABLE IF NOT EXISTS llm_judge_integrations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        provider TEXT NOT NULL,
        config JSONB NOT NULL DEFAULT '{}'::jsonb,
        encrypted_credentials TEXT,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        is_default BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      )
    `;
    await this.sql`
      CREATE INDEX IF NOT EXISTS idx_llm_judge_integrations_project
      ON llm_judge_integrations(project_id, updated_at DESC)
    `;
    await this.sql`
      CREATE TABLE IF NOT EXISTS project_llm_judge_settings (
        project_id TEXT PRIMARY KEY,
        default_integration_id TEXT REFERENCES llm_judge_integrations(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL
      )
    `;
    await this.sql`
      CREATE TABLE IF NOT EXISTS llm_metric_evaluation_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        integration_id TEXT NOT NULL,
        payload JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      )
    `;
    this.initialized = true;
  }

  async list(projectId: string): Promise<LLMJudgeIntegration[]> {
    await this.initialize();
    const rows = await this.listStored(projectId);
    return rows.map(publicIntegration);
  }

  async getStored(id: string): Promise<StoredIntegration | null> {
    await this.initialize();
    if (!this.sql) {
      return (
        (await readCollection<StoredIntegration>(INTEGRATIONS_FILE)).find(
          (row) => row.id === id,
        ) ?? null
      );
    }
    const rows = await this.sql<
      Array<{
        id: string;
        project_id: string;
        name: string;
        provider: LLMJudgeProvider;
        config: LLMJudgeIntegrationConfig;
        encrypted_credentials: string | null;
        enabled: boolean;
        is_default: boolean;
        created_at: Date;
        updated_at: Date;
      }>
    >`SELECT * FROM llm_judge_integrations WHERE id = ${id} LIMIT 1`;
    const row = rows[0];
    return row
      ? {
          id: row.id,
          projectId: row.project_id,
          name: row.name,
          provider: row.provider,
          config: row.config,
          encryptedCredentials: row.encrypted_credentials,
          enabled: row.enabled,
          isDefault: row.is_default,
          createdAt: row.created_at.toISOString(),
          updatedAt: row.updated_at.toISOString(),
        }
      : null;
  }

  async credentials(id: string): Promise<LLMJudgeCredentials> {
    const row = await this.getStored(id);
    if (!row) throw new Error("LLM integration not found.");
    return decryptJudgeCredentials(row.encryptedCredentials, row);
  }

  async save(input: {
    id?: string;
    projectId: string;
    name: string;
    provider: LLMJudgeProvider;
    config: LLMJudgeIntegrationConfig;
    credentials?: LLMJudgeCredentials;
    enabled?: boolean;
    isDefault?: boolean;
  }): Promise<LLMJudgeIntegration> {
    await this.initialize();
    const existing = input.id ? await this.getStored(input.id) : null;
    const id = existing?.id ?? uuidv4();
    const now = new Date().toISOString();
    const existingCredentials = existing
      ? decryptJudgeCredentials(existing.encryptedCredentials, existing)
      : {};
    const encryptedCredentials = input.credentials
      ? encryptJudgeCredentials(input.credentials, {
          projectId: input.projectId,
          id,
          provider: input.provider,
        })
      : encryptJudgeCredentials(existingCredentials, {
          projectId: input.projectId,
          id,
          provider: input.provider,
        });
    const row: StoredIntegration = {
      id,
      projectId: input.projectId,
      name: input.name,
      provider: input.provider,
      config: input.config,
      encryptedCredentials,
      enabled: input.enabled ?? existing?.enabled ?? true,
      isDefault: input.isDefault ?? existing?.isDefault ?? false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    if (row.isDefault) await this.clearDefault(row.projectId, row.id);
    if (!this.sql) {
      await updateCollection<StoredIntegration>(INTEGRATIONS_FILE, (rows) => [
        row,
        ...rows.filter((entry) => entry.id !== row.id),
      ]);
    } else {
      await this.sql`
        INSERT INTO llm_judge_integrations (
          id, project_id, name, provider, config, encrypted_credentials,
          enabled, is_default, created_at, updated_at
        ) VALUES (
          ${row.id}, ${row.projectId}, ${row.name}, ${row.provider},
          ${this.sql.json(row.config as unknown as postgres.JSONValue)},
          ${row.encryptedCredentials}, ${row.enabled}, ${row.isDefault},
          ${row.createdAt}, ${row.updatedAt}
        )
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          provider = EXCLUDED.provider,
          config = EXCLUDED.config,
          encrypted_credentials = EXCLUDED.encrypted_credentials,
          enabled = EXCLUDED.enabled,
          is_default = EXCLUDED.is_default,
          updated_at = EXCLUDED.updated_at
      `;
    }
    return publicIntegration(row);
  }

  async remove(id: string): Promise<void> {
    await this.initialize();
    if (!this.sql) {
      await updateCollection<StoredIntegration>(INTEGRATIONS_FILE, (rows) =>
        rows.filter((row) => row.id !== id),
      );
      return;
    }
    await this.sql`DELETE FROM llm_judge_integrations WHERE id = ${id}`;
  }

  async setDefault(projectId: string, id: string): Promise<void> {
    await this.initialize();
    await this.clearDefault(projectId, id);
    if (!this.sql) {
      await updateCollection<StoredIntegration>(INTEGRATIONS_FILE, (rows) =>
        rows.map((row) => ({
          ...row,
          isDefault: row.projectId === projectId ? row.id === id : row.isDefault,
        })),
      );
      return;
    }
    await this.sql`
      UPDATE llm_judge_integrations SET is_default = TRUE, updated_at = now()
      WHERE id = ${id} AND project_id = ${projectId}
    `;
    await this.sql`
      INSERT INTO project_llm_judge_settings (project_id, default_integration_id, updated_at)
      VALUES (${projectId}, ${id}, now())
      ON CONFLICT (project_id) DO UPDATE SET
        default_integration_id = EXCLUDED.default_integration_id,
        updated_at = EXCLUDED.updated_at
    `;
  }

  async defaultForProject(projectId: string): Promise<StoredIntegration | null> {
    if (this.sql) {
      await this.initialize();
      const settings = await this.sql<Array<{ default_integration_id: string | null }>>`
        SELECT default_integration_id
        FROM project_llm_judge_settings
        WHERE project_id = ${projectId}
        LIMIT 1
      `;
      const configuredId = settings[0]?.default_integration_id;
      if (configuredId) {
        const configured = await this.getStored(configuredId);
        if (configured?.enabled && configured.projectId === projectId) return configured;
      }
    }
    return (await this.listStored(projectId)).find((row) => row.isDefault && row.enabled)
      ?? (await this.listStored(projectId)).find((row) => row.enabled)
      ?? null;
  }

  async saveRun(run: LLMMetricEvaluationRun): Promise<void> {
    await this.initialize();
    if (!this.sql) {
      await updateCollection<LLMMetricEvaluationRun>(RUNS_FILE, (rows) => [
        run,
        ...rows.filter((row) => row.id !== run.id),
      ]);
      return;
    }
    await this.sql`
      INSERT INTO llm_metric_evaluation_runs (id, project_id, integration_id, payload, created_at, updated_at)
      VALUES (
        ${run.id}, ${run.projectId}, ${run.integrationId},
        ${this.sql.json(run as unknown as postgres.JSONValue)}, ${run.createdAt}, ${run.updatedAt}
      )
      ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at
    `;
  }

  async getRun(id: string): Promise<LLMMetricEvaluationRun | null> {
    await this.initialize();
    if (!this.sql) {
      return (
        (await readCollection<LLMMetricEvaluationRun>(RUNS_FILE)).find(
          (row) => row.id === id,
        ) ?? null
      );
    }
    const rows = await this.sql<Array<{ payload: LLMMetricEvaluationRun }>>`
      SELECT payload FROM llm_metric_evaluation_runs WHERE id = ${id} LIMIT 1
    `;
    return rows[0]?.payload ?? null;
  }

  private async listStored(projectId: string): Promise<StoredIntegration[]> {
    if (!this.sql) {
      return (await readCollection<StoredIntegration>(INTEGRATIONS_FILE))
        .filter((row) => row.projectId === projectId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    const rows = await this.sql<
      Array<{
        id: string;
        project_id: string;
        name: string;
        provider: LLMJudgeProvider;
        config: LLMJudgeIntegrationConfig;
        encrypted_credentials: string | null;
        enabled: boolean;
        is_default: boolean;
        created_at: Date;
        updated_at: Date;
      }>
    >`SELECT * FROM llm_judge_integrations WHERE project_id = ${projectId} ORDER BY updated_at DESC`;
    return rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      name: row.name,
      provider: row.provider,
      config: row.config,
      encryptedCredentials: row.encrypted_credentials,
      enabled: row.enabled,
      isDefault: row.is_default,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    }));
  }

  private async clearDefault(projectId: string, exceptId: string): Promise<void> {
    if (!this.sql) {
      await updateCollection<StoredIntegration>(INTEGRATIONS_FILE, (rows) =>
        rows.map((row) =>
          row.projectId === projectId && row.id !== exceptId
            ? { ...row, isDefault: false }
            : row,
        ),
      );
      return;
    }
    await this.sql`
      UPDATE llm_judge_integrations SET is_default = FALSE
      WHERE project_id = ${projectId} AND id <> ${exceptId}
    `;
  }
}
