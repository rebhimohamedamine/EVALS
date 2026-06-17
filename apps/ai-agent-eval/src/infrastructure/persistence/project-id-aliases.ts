/**
 * Maps legacy trace project IDs (often UUIDs from JSON storage) to the
 * canonical dashboard project slug shown in the UI.
 *
 * Example .env:
 * PROJECT_ID_ALIASES={"2c6ac70c-2118-4271-8f83-f9313620d5b1":"qwery-core"}
 */
export type ProjectIdAliases = Record<string, string>;

let cachedAliases: ProjectIdAliases | undefined;

export function getProjectIdAliases(): ProjectIdAliases {
  if (cachedAliases) return cachedAliases;

  const raw = process.env["PROJECT_ID_ALIASES"]?.trim();
  if (!raw) {
    cachedAliases = {};
    return cachedAliases;
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      cachedAliases = {};
      return cachedAliases;
    }

    cachedAliases = Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] =>
          typeof entry[0] === "string" &&
          entry[0].length > 0 &&
          typeof entry[1] === "string" &&
          entry[1].length > 0,
      ),
    );
    return cachedAliases;
  } catch {
    cachedAliases = {};
    return cachedAliases;
  }
}

export function resetProjectIdAliasesForTests(): void {
  cachedAliases = undefined;
}

export function resolveCanonicalProjectId(projectId: string): string {
  const trimmed = projectId.trim();
  if (!trimmed) return trimmed;
  return getProjectIdAliases()[trimmed] ?? trimmed;
}

/** All IDs that should match a dashboard project list query (canonical + legacy). */
export function expandProjectIdsForQuery(projectId: string): string[] {
  const canonical = resolveCanonicalProjectId(projectId.trim());
  const ids = new Set<string>([canonical, projectId.trim()]);

  for (const [legacyId, mappedCanonical] of Object.entries(getProjectIdAliases())) {
    if (mappedCanonical === canonical) {
      ids.add(legacyId);
    }
  }

  return [...ids];
}

export function matchesProjectFilter(
  traceProjectId: string,
  filterProjectId: string,
): boolean {
  const expanded = expandProjectIdsForQuery(filterProjectId);
  return expanded.includes(traceProjectId.trim());
}
