/**
 * JsonFilePromptRepository
 *
 * JSON-file fallback for the Prompt Studio when DATABASE_URL is not set.
 * Exposes the same interface as PostgresPromptRepository.
 */

import { readCollection, writeCollection } from './json-file-store';
import type {
  PromptRecord,
  PromptVariableRecord,
  PromptVersionRecord,
  RunPromptAttribution,
} from './postgres-prompt.repository';

const PROMPTS_FILE = 'prompts.json';
const VERSIONS_FILE = 'prompt-versions.json';
const ATTRIBUTIONS_FILE = 'eval-run-prompts.json';

// ─── Date revival ─────────────────────────────────────────────────────────────

function revivePrompt(raw: PromptRecord): PromptRecord {
  return {
    ...raw,
    createdAt: new Date(raw.createdAt as unknown as string),
    updatedAt: new Date(raw.updatedAt as unknown as string),
  };
}

function reviveVersion(raw: PromptVersionRecord): PromptVersionRecord {
  return {
    ...raw,
    committedAt: new Date(raw.committedAt as unknown as string),
  };
}

// ─── Repository ───────────────────────────────────────────────────────────────

export class JsonFilePromptRepository {
  private async loadPrompts(): Promise<PromptRecord[]> {
    const raw = await readCollection<PromptRecord>(PROMPTS_FILE);
    return raw.map(revivePrompt);
  }

  private async loadVersions(): Promise<PromptVersionRecord[]> {
    const raw = await readCollection<PromptVersionRecord>(VERSIONS_FILE);
    return raw.map(reviveVersion);
  }

  private async loadAttributions(): Promise<RunPromptAttribution[]> {
    return readCollection<RunPromptAttribution>(ATTRIBUTIONS_FILE);
  }

  async upsertPrompt(prompt: {
    id: string;
    alias: string;
    description: string;
    variables: PromptVariableRecord[];
  }): Promise<PromptRecord> {
    const all = await this.loadPrompts();
    const now = new Date();
    const existing = all.find((p) => p.id === prompt.id);
    const record: PromptRecord = {
      ...prompt,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const updated = existing
      ? all.map((p) => (p.id === prompt.id ? record : p))
      : [...all, record];
    await writeCollection(PROMPTS_FILE, updated);
    return record;
  }

  async findPromptById(id: string): Promise<PromptRecord | null> {
    const all = await this.loadPrompts();
    return all.find((p) => p.id === id) ?? null;
  }

  async listPrompts(): Promise<PromptRecord[]> {
    const all = await this.loadPrompts();
    return all.sort((a, b) => a.id.localeCompare(b.id));
  }

  async createVersion(version: {
    id: string;
    promptId: string;
    version: number;
    template: string;
    hash: string;
    label?: string;
    author?: string;
    committedAt: Date;
  }): Promise<PromptVersionRecord> {
    const all = await this.loadVersions();
    const record: PromptVersionRecord = version;
    await writeCollection(VERSIONS_FILE, [...all, record]);
    return record;
  }

  async getLatestVersion(promptId: string): Promise<PromptVersionRecord | null> {
    const all = await this.loadVersions();
    const forPrompt = all
      .filter((v) => v.promptId === promptId)
      .sort((a, b) => b.version - a.version);
    return forPrompt[0] ?? null;
  }

  async getVersionByNumber(promptId: string, version: number): Promise<PromptVersionRecord | null> {
    const all = await this.loadVersions();
    return all.find((v) => v.promptId === promptId && v.version === version) ?? null;
  }

  async getVersionByLabel(promptId: string, label: string): Promise<PromptVersionRecord | null> {
    const all = await this.loadVersions();
    const matches = all
      .filter((v) => v.promptId === promptId && v.label === label)
      .sort((a, b) => b.version - a.version);
    return matches[0] ?? null;
  }

  async getVersionByHash(promptId: string, hash: string): Promise<PromptVersionRecord | null> {
    const all = await this.loadVersions();
    const matches = all
      .filter((v) => v.promptId === promptId && v.hash === hash)
      .sort((a, b) => b.version - a.version);
    return matches[0] ?? null;
  }

  async listVersions(promptId: string): Promise<PromptVersionRecord[]> {
    const all = await this.loadVersions();
    return all
      .filter((v) => v.promptId === promptId)
      .sort((a, b) => b.version - a.version);
  }

  async setVersionLabel(promptId: string, version: number, label: string): Promise<void> {
    const all = await this.loadVersions();
    const updated = all.map((v) => {
      if (v.promptId !== promptId) return v;
      if (v.version === version) return { ...v, label };
      // Clear the label from any other version that had it
      if (v.label === label) return { ...v, label: undefined };
      return v;
    });
    await writeCollection(VERSIONS_FILE, updated);
  }

  async getMaxVersion(promptId: string): Promise<number> {
    const all = await this.loadVersions();
    const versions = all.filter((v) => v.promptId === promptId).map((v) => v.version);
    return versions.length > 0 ? Math.max(...versions) : 0;
  }

  // ─── Eval run attribution ──────────────────────────────────────────────────

  async saveRunPrompts(attributions: RunPromptAttribution[]): Promise<void> {
    const all = await this.loadAttributions();
    const map = new Map<string, RunPromptAttribution>(
      all.map((a) => [`${a.evalRunId}:${a.promptId}`, a]),
    );
    for (const attr of attributions) {
      map.set(`${attr.evalRunId}:${attr.promptId}`, attr);
    }
    await writeCollection(ATTRIBUTIONS_FILE, Array.from(map.values()));
  }

  async getRunPrompts(
    evalRunId: string,
  ): Promise<
    Array<{ promptId: string; promptVersionId: string; alias: string; version: number; label?: string }>
  > {
    const [attributions, prompts, versions] = await Promise.all([
      this.loadAttributions(),
      this.loadPrompts(),
      this.loadVersions(),
    ]);
    const forRun = attributions.filter((a) => a.evalRunId === evalRunId);
    return forRun.flatMap((attr) => {
      const prompt = prompts.find((p) => p.id === attr.promptId);
      const version = versions.find((v) => v.id === attr.promptVersionId);
      if (!prompt || !version) return [];
      return [
        {
          promptId: attr.promptId,
          promptVersionId: attr.promptVersionId,
          alias: prompt.alias,
          version: version.version,
          label: version.label,
        },
      ];
    });
  }
}
