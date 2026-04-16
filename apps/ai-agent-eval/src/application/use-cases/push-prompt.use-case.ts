/**
 * PushPromptUseCase
 *
 * Receives a prompt definition + template, computes its SHA-256 hash,
 * and creates a new prompt_version row only if the hash differs from the latest.
 *
 * Returns { promptId, version, hash, isNew }.
 */

import { createHash } from 'crypto';
import { randomUUID } from 'crypto';
import type { PostgresPromptRepository } from '../../infrastructure/persistence/postgres-prompt.repository';
import type { JsonFilePromptRepository } from '../../infrastructure/persistence/json-file-prompt.repository';

export type PromptRepository = PostgresPromptRepository | JsonFilePromptRepository;

export interface PushPromptCommand {
  promptId: string;
  alias: string;
  description?: string;
  variables?: Array<{ name: string; type: string; required: boolean; description?: string }>;
  template: string;
  /** Pre-computed hash (from client). If missing, computed server-side. */
  hash?: string;
  label?: string;
  author?: string;
}

export interface PushPromptResult {
  promptId: string;
  version: number;
  hash: string;
  isNew: boolean;
  label?: string;
}

export class PushPromptUseCase {
  constructor(private readonly repo: PromptRepository) {}

  async execute(command: PushPromptCommand): Promise<PushPromptResult> {
    const { promptId, alias, description, variables, template, label, author } = command;

    // Compute hash server-side (trust client hash only as a hint — always recompute)
    const hash = createHash('sha256').update(template, 'utf8').digest('hex');

    // Upsert the prompt definition (alias / description / variables may have changed)
    await this.repo.upsertPrompt({
      id: promptId,
      alias,
      description: description ?? '',
      variables: variables ?? [],
    });

    // Check if this exact template is already the latest version
    const latest = await this.repo.getLatestVersion(promptId);
    if (latest && latest.hash === hash) {
      // No change — return existing version metadata
      return {
        promptId,
        version: latest.version,
        hash,
        isNew: false,
        label: latest.label,
      };
    }

    // Create a new version (increment from max)
    const maxVersion = await this.repo.getMaxVersion(promptId);
    const newVersion = maxVersion + 1;

    const versionRecord = await this.repo.createVersion({
      id: randomUUID(),
      promptId,
      version: newVersion,
      template,
      hash,
      label,
      author,
      committedAt: new Date(),
    });

    return {
      promptId,
      version: versionRecord.version,
      hash: versionRecord.hash,
      isNew: true,
      label: versionRecord.label,
    };
  }
}
