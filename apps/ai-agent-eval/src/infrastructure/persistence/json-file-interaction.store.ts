import { newInteractionEvalId, newInteractionId } from "../../domain/interaction";
import type {
  InteractionEnv,
  InteractionEvalId,
  InteractionId,
} from "../../domain/interaction";
import type { MetricName } from "../../domain/evaluation";
import { getRubric } from "../../rubrics";
import { readCollection, writeCollection } from "./json-file-store";

const INTERACTIONS_FILE = "interactions.json";
const INTERACTION_EVALS_FILE = "interaction-evals.json";

export type LocalInteractionRow = {
  id: InteractionId;
  tenant_id: string | null;
  app: string;
  env: InteractionEnv;
  agent_name: string;
  agent_version: string;
  model_name: string;
  model_version: string | null;
  task_type: string;
  session_id: string | null;
  turn_index: number | null;
  payload: unknown;
  created_at: string;
};

export type LocalInteractionEvalRow = {
  id: InteractionEvalId;
  interaction_id: InteractionId;
  metric_name: MetricName | string;
  rubric_id: string;
  rubric_version: string;
  judge_model: string | null;
  score: number;
  label: string | null;
  reason: string | null;
  details: Record<string, unknown>;
  created_at: string;
};

type InteractionEvent = {
  event_id?: string;
  timestamp?: string;
  tenant_id?: string | null;
  app: string;
  env: string;
  agent_name: string;
  agent_version: string;
  model_name: string;
  model_version?: string | null;
  task_type: string;
  session_id?: string | null;
  turn_index?: number | null;
};

export async function saveLocalInteractionEvents(
  events: InteractionEvent[],
): Promise<number> {
  const all = await readCollection<LocalInteractionRow>(INTERACTIONS_FILE);
  const byId = new Map(all.map((row) => [String(row.id), row]));
  let stored = 0;

  for (const event of events) {
    const id = (event.event_id ?? newInteractionId()) as InteractionId;
    if (byId.has(String(id))) continue;

    byId.set(String(id), {
      id,
      tenant_id: event.tenant_id ?? null,
      app: event.app,
      env: event.env as InteractionEnv,
      agent_name: event.agent_name,
      agent_version: event.agent_version,
      model_name: event.model_name,
      model_version: event.model_version ?? null,
      task_type: event.task_type,
      session_id: event.session_id ?? null,
      turn_index: event.turn_index ?? null,
      payload: event,
      created_at: event.timestamp ?? new Date().toISOString(),
    });
    stored += 1;
  }

  await writeCollection(INTERACTIONS_FILE, Array.from(byId.values()));
  return stored;
}

export async function listLocalInteractions(): Promise<LocalInteractionRow[]> {
  return readCollection<LocalInteractionRow>(INTERACTIONS_FILE);
}

export async function getLocalInteraction(
  id: string,
): Promise<LocalInteractionRow | null> {
  const all = await listLocalInteractions();
  return all.find((row) => String(row.id) === id) ?? null;
}

export async function listLocalInteractionEvals(): Promise<
  LocalInteractionEvalRow[]
> {
  return readCollection<LocalInteractionEvalRow>(INTERACTION_EVALS_FILE);
}

export async function getLocalInteractionEvals(
  interactionId: string,
): Promise<LocalInteractionEvalRow[]> {
  const all = await listLocalInteractionEvals();
  return all
    .filter((row) => String(row.interaction_id) === interactionId)
    .sort((a, b) => String(a.metric_name).localeCompare(String(b.metric_name)));
}

export async function saveLocalInteractionEvals(
  rows: Array<Omit<LocalInteractionEvalRow, "id" | "created_at">>,
): Promise<void> {
  const all = await listLocalInteractionEvals();
  const existingKeys = new Set(
    all.map(
      (row) =>
        `${row.interaction_id}:${row.metric_name}:${row.rubric_id}:${row.rubric_version}`,
    ),
  );

  for (const row of rows) {
    const key = `${row.interaction_id}:${row.metric_name}:${row.rubric_id}:${row.rubric_version}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    all.push({
      ...row,
      id: newInteractionEvalId(),
      created_at: new Date().toISOString(),
    });
  }

  await writeCollection(INTERACTION_EVALS_FILE, all);
}

export async function selectLocalInteractionsForEval(params: {
  limit: number;
  taskType?: string;
  allowedEnvs?: string[];
}): Promise<LocalInteractionRow[]> {
  const allowedEnvs =
    params.allowedEnvs ??
    (process.env["INTERACTION_EVAL_ENVS"]?.split(",").map((v) => v.trim()) || [
      "prod",
    ]);
  const evals = await listLocalInteractionEvals();
  const evalsByInteractionId = new Map<string, LocalInteractionEvalRow[]>();

  for (const row of evals) {
    const key = String(row.interaction_id);
    const list = evalsByInteractionId.get(key) ?? [];
    list.push(row);
    evalsByInteractionId.set(key, list);
  }

  const interactions = await listLocalInteractions();
  return interactions
    .filter((row) => allowedEnvs.includes(row.env))
    .filter((row) => !params.taskType || row.task_type === params.taskType)
    .filter((row) => {
      const rubric = getRubric(row.task_type);
      if (!rubric) return false;

      const existing = evalsByInteractionId.get(String(row.id)) ?? [];
      const existingMetricNames = new Set(
        existing
          .filter(
            (e) =>
              e.rubric_id === rubric.id &&
              e.rubric_version === rubric.version,
          )
          .map((e) => e.metric_name),
      );

      return rubric.metrics.some((metric) => !existingMetricNames.has(metric.name));
    })
    .sort(
      (a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    )
    .slice(0, Math.max(1, Math.min(params.limit, 500)));
}

export async function deleteLocalInteractionEvalGroups(
  evalIds: string[],
): Promise<number> {
  const all = await listLocalInteractionEvals();
  const targetInteractionIds = new Set(
    all
      .filter((row) => evalIds.includes(String(row.id)))
      .map((row) => String(row.interaction_id)),
  );

  if (targetInteractionIds.size === 0) return 0;

  const kept = all.filter(
    (row) => !targetInteractionIds.has(String(row.interaction_id)),
  );
  await writeCollection(INTERACTION_EVALS_FILE, kept);
  return all.length - kept.length;
}
