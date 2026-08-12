import type postgres from "postgres";
import { getDashboardApiKey } from "./project-scope";

// Infers which organization a project (and by extension, any trace filed
// under it) belongs to, for low-level ingestion paths that only carry a raw
// api key — not a full AuthenticatedIdentity — and so can't go through
// dashboard.controller.ts's stricter, identity-checked org resolution.
// Trace ingestion must never fail just because org plumbing can't decide an
// owner, so this always finds a home for a project rather than throwing:
//   1. an existing org this exact api key has already used,
//   2. else the org the default dashboard key's projects use,
//   3. else the "Guepard" bootstrap org the org migration always creates.
export async function inferOrgIdForApiKey(
  sql: postgres.Sql,
  apiKey: string,
): Promise<string | null> {
  const [own] = await sql<{ org_id: string }[]>`
    SELECT org_id FROM eval_projects
    WHERE api_key = ${apiKey} AND org_id IS NOT NULL
    ORDER BY created_at ASC LIMIT 1
  `;
  if (own?.org_id) return own.org_id;

  const dashboardKey = getDashboardApiKey();
  if (apiKey !== dashboardKey) {
    const [fallback] = await sql<{ org_id: string }[]>`
      SELECT org_id FROM eval_projects
      WHERE api_key = ${dashboardKey} AND org_id IS NOT NULL
      ORDER BY created_at ASC LIMIT 1
    `;
    if (fallback?.org_id) return fallback.org_id;
  }

  const [guepard] = await sql<{ id: string }[]>`
    SELECT id FROM organizations WHERE LOWER(name) = 'guepard' LIMIT 1
  `;
  return guepard?.id ?? null;
}

// For a session-cookie caller acting on a project that already exists: reuse
// that project's own stored key instead of a shared operator secret. If the
// same project id was ever created under more than one key (e.g. a key
// rotation), this deliberately picks the most recently active row rather
// than guessing — there's no single "the" key otherwise.
export async function resolveProjectApiKey(
  sql: postgres.Sql,
  projectId: string,
): Promise<string | null> {
  const [row] = await sql<{ api_key: string }[]>`
    SELECT api_key FROM eval_projects WHERE id = ${projectId} ORDER BY updated_at DESC LIMIT 1
  `;
  return row?.api_key ?? null;
}
