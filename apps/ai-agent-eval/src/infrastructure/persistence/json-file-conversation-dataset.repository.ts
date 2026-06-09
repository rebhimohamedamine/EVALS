import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";
import type {
  ConversationDataset,
  ConversationDatasetId,
  ConversationExample,
  ConversationExampleId,
  ConversationTurn,
} from "../../domain/conversation-eval";
import { readCollection, writeCollection } from "./json-file-store";

const DATASETS_FILE = "conversation-datasets.json";
const EXAMPLES_FILE = "conversation-examples.json";

function reviveDataset(raw: ConversationDataset): ConversationDataset {
  return {
    ...raw,
    projectId:
      (raw as ConversationDataset & { projectId?: string }).projectId ??
      "default",
    sourceType:
      (raw as ConversationDataset & { sourceType?: ConversationDataset["sourceType"] })
        .sourceType ?? "manual",
    sourceMetadata:
      (raw as ConversationDataset & { sourceMetadata?: Record<string, unknown> })
        .sourceMetadata ?? {},
    createdAt: new Date(raw.createdAt as unknown as string),
    updatedAt: new Date(raw.updatedAt as unknown as string),
  };
}

function reviveExample(raw: ConversationExample): ConversationExample {
  const rawVersionId = raw.metadata?.["__datasetVersionId"];
  return {
    ...raw,
    versionId:
      (raw as ConversationExample & { versionId?: string | null }).versionId ??
      (typeof rawVersionId === "string" ? rawVersionId : null),
    turns: raw.turns
      .map((turn): ConversationTurn | null => {
        const legacy = turn as ConversationTurn & {
          userMessage?: string;
          goldenResponse?: string | null;
        };
        const input = legacy.input ?? legacy.userMessage ?? "";
        const groundTruth =
          legacy.groundTruth ??
          (typeof legacy.goldenResponse === "string"
            ? legacy.goldenResponse
            : "");
        if (!input || !groundTruth) return null;
        return {
          input,
          groundTruth,
          output: legacy.output ?? null,
          ...(legacy.metadata ? { metadata: legacy.metadata } : {}),
        };
      })
      .filter((turn): turn is ConversationTurn => turn !== null),
    metadata: raw.metadata ?? {},
    createdAt: new Date(raw.createdAt as unknown as string),
  };
}

export class JsonFileConversationDatasetRepository
  implements ConversationDatasetRepository
{
  async saveDataset(dataset: ConversationDataset): Promise<void> {
    const all = await this.loadDatasets();
    const idx = all.findIndex((d) => d.id === dataset.id);
    if (idx >= 0) {
      all[idx] = dataset;
    } else {
      all.push(dataset);
    }
    await writeCollection(DATASETS_FILE, all);
  }

  async findDatasetById(
    id: ConversationDatasetId,
  ): Promise<ConversationDataset | null> {
    const all = await this.loadDatasets();
    return all.find((d) => d.id === id) ?? null;
  }

  async listDatasets(projectId?: string): Promise<ConversationDataset[]> {
    const all = await this.loadDatasets();
    const ordered = all.sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
    if (!projectId) return ordered;
    return ordered.filter((d) => d.projectId === projectId);
  }

  async listExampleCounts(): Promise<Map<ConversationDatasetId, number>> {
    const counts = new Map<ConversationDatasetId, number>();
    for (const example of await this.loadExamples()) {
      counts.set(example.datasetId, (counts.get(example.datasetId) ?? 0) + 1);
    }
    return counts;
  }

  async saveExamples(examples: ConversationExample[]): Promise<void> {
    const all = await this.loadExamples();
    for (const ex of examples) {
      const idx = all.findIndex((e) => e.id === ex.id);
      if (idx >= 0) {
        all[idx] = ex;
      } else {
        all.push(ex);
      }
    }
    await writeCollection(EXAMPLES_FILE, all);
  }

  async listExamples(
    datasetId: ConversationDatasetId,
  ): Promise<ConversationExample[]> {
    const all = await this.loadExamples();
    return all.filter((e) => e.datasetId === datasetId);
  }

  async findExampleById(
    id: ConversationExampleId,
  ): Promise<ConversationExample | null> {
    const all = await this.loadExamples();
    return all.find((e) => e.id === id) ?? null;
  }

  private async loadDatasets(): Promise<ConversationDataset[]> {
    const raw = await readCollection<ConversationDataset>(DATASETS_FILE);
    return raw.map(reviveDataset);
  }

  private async loadExamples(): Promise<ConversationExample[]> {
    const raw = await readCollection<ConversationExample>(EXAMPLES_FILE);
    return raw.map(reviveExample);
  }
}
