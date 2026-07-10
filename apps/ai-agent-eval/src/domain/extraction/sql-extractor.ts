import { BaseExtractor } from "./extractor-base";

function stripCodeFenceLanguage(value: string): string {
  return value.replace(/^\s*```[a-z0-9_-]*\s*/i, "").replace(/\s*```\s*$/i, "");
}

function parseJsonLike(output: string): unknown {
  const trimmed = output.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

function isSql(value: string): boolean {
  return /^(select|with|insert|update|delete)\b/i.test(value.trim());
}

function sqlFromJson(value: unknown, depth = 0): string | undefined {
  if (depth > 8 || value == null) return undefined;

  if (Array.isArray(value)) {
    // Agent traces (e.g. a tool-call history) are chronological: when an
    // agent retries a query after a failure (wrong table case, a typo, etc.)
    // and succeeds, the LAST entry is the one it actually concluded with.
    // Scanning forward would return the first (possibly failed) attempt
    // instead, scoring the agent against SQL it never actually ran.
    for (let i = value.length - 1; i >= 0; i -= 1) {
      const candidate = sqlFromJson(value[i], depth + 1);
      if (candidate) return candidate;
    }
    return undefined;
  }

  if (typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;

  const artifactType = typeof record["type"] === "string" ? record["type"] : "";
  const artifactName = typeof record["name"] === "string" ? record["name"] : "";
  const artifactData = record["data"];
  if (
    (artifactType === "sql" || artifactName.toLowerCase().endsWith(".sql")) &&
    typeof artifactData === "string" &&
    isSql(artifactData)
  ) {
    return artifactData.trim();
  }

  for (const key of ["sqlQuery", "generatedSql", "sql", "query"]) {
    const candidate = record[key];
    if (typeof candidate === "string" && isSql(candidate)) {
      return candidate.trim();
    }
  }

  for (const child of Object.values(record)) {
    const candidate = sqlFromJson(child, depth + 1);
    if (candidate) return candidate;
  }

  return undefined;
}

function extractSqlCandidate(output: string): string | undefined {
  const trimmed = output.trim();
  if (!trimmed) return undefined;

  const jsonCandidate = sqlFromJson(parseJsonLike(trimmed));
  if (jsonCandidate) return jsonCandidate;

  const fencedMatches = Array.from(
    trimmed.matchAll(/```(?:sql)?\s*([\s\S]*?)```/gi),
  );
  for (const match of fencedMatches) {
    const candidate = match[1]?.trim();
    if (candidate && isSql(candidate)) {
      return candidate;
    }
  }

  const jsonSqlMatch =
    /"(generatedSql|sql|query)"\s*:\s*"([\s\S]*?)"/i.exec(trimmed);
  if (jsonSqlMatch?.[2]) {
    const candidate = jsonSqlMatch[2]
      .replace(/\\"/g, '"')
      .replace(/\\n/g, "\n")
      .trim();
    if (isSql(candidate)) {
      return candidate;
    }
  }

  const inline = stripCodeFenceLanguage(trimmed);
  if (isSql(inline)) {
    return inline.replace(/;+\s*$/g, "").trim();
  }

  const statementMatch =
    /\b(select|with|insert|update|delete)\b[\s\S]*?(?:;|$)/i.exec(trimmed);
  return statementMatch?.[0]?.replace(/;+\s*$/g, "").trim();
}

export class SqlExtractor extends BaseExtractor {
  readonly id = "sql";

  extract(output: string) {
    const sql = extractSqlCandidate(output);
    return sql ? { sql } : {};
  }
}
