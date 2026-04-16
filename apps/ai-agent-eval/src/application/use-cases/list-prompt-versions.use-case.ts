/**
 * ListPromptVersionsUseCase
 *
 * Lists all versions for a given prompt ID, plus lists all prompts
 * with their latest version metadata attached.
 */

import type { PromptRecord, PromptVersionRecord } from '../../infrastructure/persistence/postgres-prompt.repository';
import type { PromptRepository } from './push-prompt.use-case';

export interface PromptSummary {
  id: string;
  alias: string;
  description: string;
  variables: PromptRecord['variables'];
  createdAt: Date;
  updatedAt: Date;
  latestVersion?: {
    id: string;
    version: number;
    hash: string;
    label?: string;
    committedAt: Date;
  };
}

export class ListPromptVersionsUseCase {
  constructor(private readonly repo: PromptRepository) {}

  async listVersions(promptId: string): Promise<PromptVersionRecord[]> {
    return this.repo.listVersions(promptId);
  }

  /** Lists all registered prompts with their latest version metadata. */
  async listPromptsWithLatestVersion(): Promise<PromptSummary[]> {
    const prompts = await this.repo.listPrompts();

    return Promise.all(
      prompts.map(async (prompt): Promise<PromptSummary> => {
        const latest = await this.repo.getLatestVersion(prompt.id);
        return {
          id: prompt.id,
          alias: prompt.alias,
          description: prompt.description,
          variables: prompt.variables,
          createdAt: prompt.createdAt,
          updatedAt: prompt.updatedAt,
          latestVersion: latest
            ? {
                id: latest.id,
                version: latest.version,
                hash: latest.hash,
                label: latest.label,
                committedAt: latest.committedAt,
              }
            : undefined,
        };
      }),
    );
  }

  async setVersionLabel(promptId: string, version: number, label: string): Promise<void> {
    await this.repo.setVersionLabel(promptId, version, label);
  }
}
