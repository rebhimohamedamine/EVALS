export function extractSqlFromText(text: string): string {
  if (!text) return text;

  const trimmed = text.trim();

  const cleanSql = (sql: string): string =>
    sql
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\s+$/gm, "")
      .trim();

  const parseSqlFromJson = (value: string): string | null => {
    try {
      const parsed = JSON.parse(value) as Record<string, unknown>;
      for (const key of ["query", "sql", "sql_query"]) {
        const candidate = parsed[key];
        if (
          typeof candidate === "string" &&
          /^\s*(SELECT|WITH|INSERT|UPDATE|DELETE)\b/i.test(candidate)
        ) {
          return cleanSql(candidate);
        }
      }
      if (typeof parsed["text"] === "string") {
        const nested = extractSqlFromText(parsed["text"]);
        if (nested && nested !== parsed["text"]) return cleanSql(nested);
      }
      return null;
    } catch {
      return null;
    }
  };

  // 0) Direct JSON payload output from harness or agent wrappers.
  const directJson = parseSqlFromJson(trimmed);
  if (directJson) return directJson;

  // 0b) JSON object embedded in a longer response.
  const firstObj = trimmed.indexOf("{");
  const lastObj = trimmed.lastIndexOf("}");
  if (firstObj !== -1 && lastObj > firstObj) {
    const embeddedJson = parseSqlFromJson(trimmed.slice(firstObj, lastObj + 1));
    if (embeddedJson) return embeddedJson;
  }

  // 1. Fenced code blocks with `sql` or empty
  const fencedRegex = /```(?:sql)?\s*([\s\S]*?)\s*```/i;
  const fencedMatch = RegExp(fencedRegex).exec(trimmed);
  if (fencedMatch && fencedMatch[1]) {
    return cleanSql(fencedMatch[1]);
  }

  // 2. Inline backticks if they contain SELECT, INSERT, UPDATE, etc.
  const inlineRegex = /`([^`]+)`/g;
  let match;
  while ((match = inlineRegex.exec(trimmed)) !== null) {
    const content = match[1]?.trim() || "";
    if (/^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(content)) {
      return cleanSql(content);
    }
  }

  // 3. Keyword-based scanning (look for first SELECT)
  const keywordMatch = trimmed.match(/\b(SELECT|WITH|INSERT|UPDATE|DELETE)\b/i);
  if (keywordMatch?.index != null) {
    const tail = trimmed.slice(keywordMatch.index);
    const cut = tail.search(
      /(?:```|\n\s*\{\s*"|"\s*,\s*"(?:description|datasource|results|rows)"\s*:)/i,
    );
    return cleanSql(cut === -1 ? tail : tail.slice(0, cut));
  }

  // 4. Fallback to original text
  return trimmed;
}
