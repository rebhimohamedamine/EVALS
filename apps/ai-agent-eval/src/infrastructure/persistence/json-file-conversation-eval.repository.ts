import type {
  ConversationEvalRepository,
  ListConversationRunsFilter,
} from "../../domain/ports/conversation-eval-repository.port";
import type {
  ConversationEvalResult,
  ConversationEvalRun,
  ConversationEvalRunId,
} from "../../domain/conversation-eval";
import type { EvaluationRunStatus } from "../../domain/evaluation";
import { readCollection, writeCollection } from "./json-file-store";

const RUNS_FILE = "conversation-eval-runs.json";
const RESULTS_FILE = "conversation-eval-results.json";

function reviveRun(raw: ConversationEvalRun): ConversationEvalRun {
  return {
    ...raw,
    createdAt: new Date(raw.createdAt as unknown as string),
    startedAt: raw.startedAt
      ? new Date(raw.startedAt as unknown as string)
      : null,
    completedAt: raw.completedAt
      ? new Date(raw.completedAt as unknown as string)
      : null,
  };
}

function reviveResult(raw: ConversationEvalResult): ConversationEvalResult {
  return {
    ...raw,
    createdAt: new Date(raw.createdAt as unknown as string),
  };
}

export class JsonFileConversationEvalRepository
  implements ConversationEvalRepository
{
  async saveRun(run: ConversationEvalRun): Promise<void> {
    const all = await this.loadRuns();
    all.push(run);
    await writeCollection(RUNS_FILE, all);
  }

  async updateRun(run: ConversationEvalRun): Promise<void> {
    const all = await this.loadRuns();
    const idx = all.findIndex((r) => r.id === run.id);
    if (idx >= 0) {
      all[idx] = run;
    } else {
      all.push(run);
    }
    await writeCollection(RUNS_FILE, all);
  }

  async findRunById(id: ConversationEvalRunId): Promise<ConversationEvalRun | null> {
    const all = await this.loadRuns();
    return all.find((r) => r.id === id) ?? null;
  }

  async listRuns(filter?: ListConversationRunsFilter): Promise<ConversationEvalRun[]> {
    const all = await this.loadRuns();
    const sorted = all.sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
    if (filter?.datasetIds !== undefined) {
      const datasetIds = filter.datasetIds;
      return sorted.filter((r) => datasetIds.includes(r.datasetId));
    }
    return filter?.datasetId
      ? sorted.filter((r) => r.datasetId === filter.datasetId)
      : sorted;
  }

  async saveResult(result: ConversationEvalResult): Promise<void> {
    const all = await this.loadResults();
    all.push(result);
    await writeCollection(RESULTS_FILE, all);
  }

  async listResults(runId: ConversationEvalRunId): Promise<ConversationEvalResult[]> {
    const all = await this.loadResults();
    return all.filter((r) => r.runId === runId);
  }

  async updateRunStatus(
    id: ConversationEvalRunId,
    status: EvaluationRunStatus,
    patch?: Partial<
      Pick<ConversationEvalRun, "errorMessage" | "startedAt" | "completedAt">
    >,
  ): Promise<void> {
    const all = await this.loadRuns();
    const idx = all.findIndex((r) => r.id === id);
    if (idx < 0) return;
    all[idx] = { ...all[idx]!, status, ...(patch ?? {}) };
    await writeCollection(RUNS_FILE, all);
  }

  private async loadRuns(): Promise<ConversationEvalRun[]> {
    const raw = await readCollection<ConversationEvalRun>(RUNS_FILE);
    return raw.map(reviveRun);
  }

  private async loadResults(): Promise<ConversationEvalResult[]> {
    const raw = await readCollection<ConversationEvalResult>(RESULTS_FILE);
    return raw.map(reviveResult);
  }
}

