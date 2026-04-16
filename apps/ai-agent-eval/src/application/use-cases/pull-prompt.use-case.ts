/**
 * PullPromptUseCase
 *
 * Accepts { promptId, version?, label?, hash? } and returns the matching
 * PromptVersion record.  Defaults to the latest version when no qualifier given.
 */

import type { PostgresPromptRepository, PromptVersionRecord } from '../../infrastructure/persistence/postgres-prompt.repository';
import type { JsonFilePromptRepository } from '../../infrastructure/persistence/json-file-prompt.repository';
import type { PromptRepository } from './push-prompt.use-case';

export interface PullPromptQuery {
  promptId: string;
  version?: number;
  label?: string;
  hash?: string;
}

export class PromptVersionNotFoundError extends Error {
  constructor(promptId: string, qualifier: string) {
    super(`Prompt version not found: ${promptId} (${qualifier})`);
    this.name = 'PromptVersionNotFoundError';
  }
}

export class PullPromptUseCase {
  constructor(private readonly repo: PromptRepository) {}

  async execute(query: PullPromptQuery): Promise<PromptVersionRecord> {
    const { promptId, version, label, hash } = query;

    let record: PromptVersionRecord | null = null;

    if (version !== undefined) {
      record = await this.repo.getVersionByNumber(promptId, version);
      if (!record) throw new PromptVersionNotFoundError(promptId, `v${version}`);
    } else if (label) {
      record = await this.repo.getVersionByLabel(promptId, label);
      if (!record) throw new PromptVersionNotFoundError(promptId, `label:${label}`);
    } else if (hash) {
      record = await this.repo.getVersionByHash(promptId, hash);
      if (!record) throw new PromptVersionNotFoundError(promptId, `hash:${hash.substring(0, 8)}`);
    } else {
      record = await this.repo.getLatestVersion(promptId);
      if (!record) throw new PromptVersionNotFoundError(promptId, 'latest');
    }

    return record;
  }
}
