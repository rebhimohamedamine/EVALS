import type {
  SyntheticBenchmarkCase,
  SyntheticDifficulty,
  SyntheticExpectedBehavior,
  SyntheticGenerationMethod,
  SyntheticSchemaSpec,
} from '../types';

const DIFFICULTIES: SyntheticDifficulty[] = [
  'easy',
  'medium',
  'hard',
  'ambiguous',
  'adversarial',
];

export function normalizeSyntheticName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function normalizeDifficulty(value: unknown): SyntheticDifficulty {
  if (typeof value !== 'string') return 'medium';
  const normalized = value.trim().toLowerCase();
  return DIFFICULTIES.includes(normalized as SyntheticDifficulty)
    ? (normalized as SyntheticDifficulty)
    : 'medium';
}

export function normalizeExpectedBehavior(
  value: unknown,
): SyntheticExpectedBehavior {
  if (typeof value !== 'string') return 'answer';
  return value.trim().toLowerCase() === 'refuse' ? 'refuse' : 'answer';
}

export function firstTable(schema: SyntheticSchemaSpec) {
  return schema.tables[0];
}

export function firstNumericColumn(
  schema: SyntheticSchemaSpec,
  tableName?: string,
): string {
  const table =
    schema.tables.find((entry) => entry.name === tableName) ?? firstTable(schema);
  return (
    table?.columns.find(
      (column) => column.type === 'number' || column.type === 'integer',
    )?.name ??
    table?.columns[0]?.name ??
    'id'
  );
}

export function firstTextColumn(
  schema: SyntheticSchemaSpec,
  tableName?: string,
): string {
  const table =
    schema.tables.find((entry) => entry.name === tableName) ?? firstTable(schema);
  return (
    table?.columns.find((column) => column.type === 'text')?.name ??
    table?.columns[0]?.name ??
    'name'
  );
}

export function firstDateColumn(
  schema: SyntheticSchemaSpec,
  tableName?: string,
): string | null {
  const table =
    schema.tables.find((entry) => entry.name === tableName) ?? firstTable(schema);
  return table?.columns.find((column) => column.type === 'date')?.name ?? null;
}

export function findJoinPair(schema: SyntheticSchemaSpec):
  | {
      leftTable: string;
      leftColumn: string;
      rightTable: string;
      rightColumn: string;
    }
  | null {
  for (const table of schema.tables) {
    for (const column of table.columns) {
      if (!column.references) continue;
      return {
        leftTable: table.name,
        leftColumn: column.name,
        rightTable: column.references.table,
        rightColumn: column.references.column,
      };
    }
  }
  return null;
}

export function schemaSummary(schema: SyntheticSchemaSpec): string {
  return schema.tables
    .map((table) => {
      const columns = table.columns
        .map((column) => {
          const flags = [
            column.primaryKey ? 'pk' : null,
            column.references
              ? `fk:${column.references.table}.${column.references.column}`
              : null,
          ]
            .filter((item): item is string => Boolean(item))
            .join('|');
          return `${column.name}:${column.type}${flags ? `(${flags})` : ''}`;
        })
        .join(', ');
      return `- ${table.name}(${columns})`;
    })
    .join('\n');
}

export function withCasePrefix(
  cases: SyntheticBenchmarkCase[],
  method: SyntheticGenerationMethod,
): SyntheticBenchmarkCase[] {
  const counters = new Map<SyntheticDifficulty, number>();
  const methodKey = normalizeSyntheticName(method);

  return cases.map((caseItem) => {
    const current = (counters.get(caseItem.difficulty) ?? 0) + 1;
    counters.set(caseItem.difficulty, current);
    return {
      ...caseItem,
      id: `${methodKey}__${caseItem.difficulty}__${String(current).padStart(3, '0')}`,
      source: {
        method,
        ...caseItem.source,
      },
    };
  });
}

