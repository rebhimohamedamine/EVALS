import type { DatasetRow } from '../../eval-dataset';
import type { BirdBenchmarkOptions, BirdDifficulty, BirdExample } from './types';

type DatasetServerRow = {
  row?: {
    db_id?: unknown;
    question?: unknown;
    SQL?: unknown;
    evidence?: unknown;
    difficulty?: unknown;
    question_id?: unknown;
  };
};

type DatasetServerResponse = {
  rows?: DatasetServerRow[];
  num_rows_total?: number;
};

type DatasetSplitsResponse = {
  splits?: Array<{
    dataset?: string;
    config?: string;
    split?: string;
  }>;
};

const HF_ROWS_URL = 'https://datasets-server.huggingface.co/rows';
const HF_SPLITS_URL = 'https://datasets-server.huggingface.co/splits';
const HF_DATASET = 'birdsql/bird_mini_dev';
const PAGE_SIZE = 100;
const BIRD_ANNOTATION_DEFINITIONS = {
  correctness: {
    type: 'categorical',
    labels: ['correct', 'incorrect'],
  },
  difficulty: {
    type: 'categorical',
    labels: ['simple', 'moderate', 'challenging'],
  },
  confidence: {
    type: 'continuous',
    range: [0, 1],
  },
} as const;

function isBirdDifficulty(value: unknown): value is BirdDifficulty {
  return value === 'simple' || value === 'moderate' || value === 'challenging';
}

function normalizeLimit(limit: number | undefined): number | undefined {
  if (limit == null) return undefined;
  if (!Number.isFinite(limit) || limit <= 0) return undefined;
  return Math.floor(limit);
}

function shouldRetry(status: number | undefined): boolean {
  return status === 408 || status === 429 || (status != null && status >= 500);
}

async function fetchPage(url: string, attempt = 0): Promise<DatasetServerResponse> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      if (attempt < 2 && shouldRetry(res.status)) {
        return fetchPage(url, attempt + 1);
      }
      throw new Error(`HuggingFace dataset server returned ${res.status}`);
    }
    return (await res.json()) as DatasetServerResponse;
  } catch (error) {
    if (attempt < 2) {
      return fetchPage(url, attempt + 1);
    }
    throw new Error(
      `[BirdBenchmark] Failed to fetch BIRD examples: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

async function fetchSplits(attempt = 0): Promise<DatasetSplitsResponse> {
  const url = `${HF_SPLITS_URL}?dataset=${encodeURIComponent(HF_DATASET)}`;
  try {
    const res = await fetch(url);
    if (!res.ok) {
      if (attempt < 2 && shouldRetry(res.status)) {
        return fetchSplits(attempt + 1);
      }
      throw new Error(`HuggingFace dataset server returned ${res.status}`);
    }
    return (await res.json()) as DatasetSplitsResponse;
  } catch (error) {
    if (attempt < 2) {
      return fetchSplits(attempt + 1);
    }
    throw new Error(
      `[BirdBenchmark] Failed to resolve BIRD split metadata: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

async function resolveConfigForSplit(split: string): Promise<string> {
  const payload = await fetchSplits();
  const splits = Array.isArray(payload.splits) ? payload.splits : [];
  const exact = splits.find((entry) => entry.split === split && typeof entry.config === 'string');
  if (exact?.config) return exact.config;
  const configMatch = splits.find((entry) => entry.config === split && typeof entry.config === 'string');
  if (configMatch?.config) return configMatch.config;
  return split;
}

function parseRow(raw: DatasetServerRow): BirdExample | null {
  const row = raw.row;
  if (!row) return null;
  if (typeof row.db_id !== 'string') return null;
  if (typeof row.question !== 'string') return null;
  if (typeof row.SQL !== 'string') return null;
  if (!isBirdDifficulty(row.difficulty)) return null;

  const questionId =
    typeof row.question_id === 'number' || typeof row.question_id === 'string'
      ? String(row.question_id)
      : null;
  if (!questionId) return null;

  return {
    id: `${row.db_id}__${questionId}`,
    dbId: row.db_id,
    question: row.question,
    goldenSql: row.SQL,
    evidence: typeof row.evidence === 'string' ? row.evidence : '',
    difficulty: row.difficulty,
  };
}

export async function loadBirdExamples(
  options: BirdBenchmarkOptions = {},
): Promise<BirdExample[]> {
  const split = options.split ?? 'mini_dev_sqlite';
  const config = await resolveConfigForSplit(split);
  const limit = normalizeLimit(options.limit);
  const taskFilter =
    options.tasks && options.tasks.length > 0 ? new Set(options.tasks) : null;
  const difficultyFilter =
    options.difficulty && options.difficulty.length > 0
      ? new Set(options.difficulty)
      : null;

  const examples: BirdExample[] = [];
  let offset = 0;
  let totalRows: number | null = null;

  while (true) {
    if (limit != null && examples.length >= limit) break;
    if (totalRows != null && offset >= totalRows) break;

    const length =
      limit != null ? Math.min(PAGE_SIZE, limit - examples.length) : PAGE_SIZE;
    const url =
      `${HF_ROWS_URL}?dataset=${encodeURIComponent(HF_DATASET)}` +
      `&config=${encodeURIComponent(config)}` +
      `&split=${encodeURIComponent(split)}` +
      `&offset=${offset}` +
      `&length=${length}`;

    const page = await fetchPage(url);
    const rows = Array.isArray(page.rows) ? page.rows : [];
    totalRows = typeof page.num_rows_total === 'number' ? page.num_rows_total : totalRows;

    if (rows.length === 0) break;

    for (const raw of rows) {
      const example = parseRow(raw);
      if (!example) continue;
      if (taskFilter && !taskFilter.has(example.dbId as never)) continue;
      if (difficultyFilter && !difficultyFilter.has(example.difficulty)) continue;
      examples.push(example);
      if (limit != null && examples.length >= limit) break;
    }

    offset += rows.length;
  }

  if (examples.length === 0) {
    throw new Error(
      `[BirdBenchmark] No BIRD examples matched the requested filters for split "${split}".`,
    );
  }

  return examples;
}

export function birdExampleToDatasetRow(
  example: BirdExample,
  options: {
    benchmarkName?: string;
    split?: string;
    includeEvidence?: boolean;
  } = {},
): DatasetRow {
  const split = options.split ?? 'mini_dev_sqlite';
  const includeEvidence = options.includeEvidence ?? true;

  return {
    id: example.id,
    input:
      includeEvidence && example.evidence
        ? `[Evidence: ${example.evidence}]\n\n${example.question}`
        : example.question,
    output: null,
    groundTruth: example.goldenSql,
    metadata: {
      benchmarkId: 'bird',
      benchmarkName: options.benchmarkName ?? `bird-${split}`,
      benchmarkTitle: 'BIRD mini dev',
      benchmarkDataset: HF_DATASET,
      benchmarkSplit: split,
      benchmarkTask: example.dbId,
      birdDbId: example.dbId,
      birdQuestion: example.question,
      birdEvidence: example.evidence,
      birdDifficulty: example.difficulty,
      birdGoldenSql: example.goldenSql,
      annotationDefinitions: BIRD_ANNOTATION_DEFINITIONS,
      groundTruthAnnotations: [
        {
          key: 'correctness',
          type: 'categorical',
          value: 'correct',
          source: 'heuristic',
        },
        {
          key: 'difficulty',
          type: 'categorical',
          value: example.difficulty,
          source: 'heuristic',
        },
      ],
    },
  };
}

export async function loadBirdDatasetRows(
  options: BirdBenchmarkOptions = {},
): Promise<DatasetRow[]> {
  const examples = await loadBirdExamples(options);
  return examples.map((example) =>
    birdExampleToDatasetRow(example, {
      split: options.split,
      includeEvidence: options.includeEvidence,
    }),
  );
}
