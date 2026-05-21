import type { RepositoryExperimentRun } from "../../domain/repository-experiments";
import { readCollection, writeCollection } from "./json-file-store";

const RUNS_FILE = "repository-experiment-runs.json";

export async function saveRepositoryExperimentRun(
  run: RepositoryExperimentRun,
): Promise<void> {
  const runs = await readCollection<RepositoryExperimentRun>(RUNS_FILE);
  const index = runs.findIndex((item) => item.id === run.id);
  if (index >= 0) {
    runs[index] = run;
  } else {
    runs.push(run);
  }
  await writeCollection(RUNS_FILE, runs);
}

export async function listRepositoryExperimentRuns(): Promise<
  RepositoryExperimentRun[]
> {
  const runs = await readCollection<RepositoryExperimentRun>(RUNS_FILE);
  return runs.sort((left, right) =>
    left.createdAt > right.createdAt ? -1 : 1,
  );
}

export async function getRepositoryExperimentRun(
  runId: string,
): Promise<RepositoryExperimentRun | null> {
  const runs = await readCollection<RepositoryExperimentRun>(RUNS_FILE);
  return runs.find((run) => run.id === runId) ?? null;
}
