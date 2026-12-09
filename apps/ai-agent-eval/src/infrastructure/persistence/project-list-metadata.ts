import type postgres from "postgres";
import {
  findRegisteredExperimentRepository,
  listRepositoryExperiments,
} from "../repositories/experiment-discovery";

export type ProjectListMetadata = {
  experimentCount: number;
  owner: string | null;
};

async function loadExperimentIdsByProject(
  sql: postgres.Sql,
  projectIds: string[],
): Promise<Map<string, Set<string>>> {
  const idsByProject = new Map<string, Set<string>>();
  if (projectIds.length === 0) return idsByProject;

  const runRows = await sql<{ repository_id: string; experiment_id: string }[]>`
    SELECT DISTINCT repository_id, experiment_id
    FROM repository_experiment_runs
    WHERE repository_id = ANY(${projectIds})
  `;
  for (const row of runRows) {
    const ids = idsByProject.get(row.repository_id) ?? new Set<string>();
    ids.add(row.experiment_id);
    idsByProject.set(row.repository_id, ids);
  }

  for (const projectId of projectIds) {
    const repository = findRegisteredExperimentRepository(projectId);
    if (!repository) continue;
    try {
      const definitions = await listRepositoryExperiments(repository);
      const ids = idsByProject.get(projectId) ?? new Set<string>();
      for (const definition of definitions) ids.add(definition.id);
      idsByProject.set(projectId, ids);
    } catch {
      // A broken experiment file must not take the whole project list down;
      // the count falls back to experiments that already have persisted runs.
    }
  }

  return idsByProject;
}

/**
 * The project owner is the user who created it. Projects created before
 * `created_by_user_id` existed fall back to the earliest admin of their org.
 */
async function loadOwnerEmailsByProject(
  sql: postgres.Sql,
  projectIds: string[],
): Promise<Map<string, string>> {
  const owners = new Map<string, string>();
  if (projectIds.length === 0) return owners;

  const rows = await sql<{ id: string; owner_email: string | null }[]>`
    SELECT DISTINCT ON (p.id)
      p.id,
      COALESCE(
        creator.email,
        (
          SELECT admin_user.email
          FROM organization_members member
          JOIN users admin_user ON admin_user.id = member.user_id
          WHERE member.org_id = p.org_id AND member.role = 'admin'
          ORDER BY member.created_at ASC
          LIMIT 1
        )
      ) AS owner_email
    FROM eval_projects p
    LEFT JOIN users creator ON creator.id = p.created_by_user_id
    WHERE p.id = ANY(${projectIds})
    ORDER BY p.id, p.created_at ASC
  `;
  for (const row of rows) {
    if (row.owner_email) owners.set(row.id, row.owner_email);
  }

  return owners;
}

export async function loadProjectListMetadata(
  sql: postgres.Sql,
  projectIds: string[],
): Promise<Map<string, ProjectListMetadata>> {
  const [experimentIdsByProject, ownersByProject] = await Promise.all([
    loadExperimentIdsByProject(sql, projectIds),
    loadOwnerEmailsByProject(sql, projectIds),
  ]);

  return new Map(
    projectIds.map((projectId) => [
      projectId,
      {
        experimentCount: experimentIdsByProject.get(projectId)?.size ?? 0,
        owner: ownersByProject.get(projectId) ?? null,
      },
    ]),
  );
}
