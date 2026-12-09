import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { StartRepositoryExperimentRunUseCase } from "../../application/use-cases/start-repository-experiment-run.use-case";
import { ExecuteRepositoryExperimentRunV2UseCase } from "../../application/use-cases/execute-repository-experiment-run-v2.use-case";
import { getContainer } from "../container";
import {
  findRegisteredExperimentRepository,
  getRepositoryExperiment,
  listRegisteredExperimentRepositories,
  listRepositoryExperiments,
  loadSuiteRegistry,
} from "../repositories/experiment-discovery";
import {
  getRepositoryExperimentRun,
  listRepositoryExperimentRuns,
} from "../persistence/repository-experiment-run.store";

const startExperimentRunSchema = z.object({
  before: z.string().min(1).optional(),
  after: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  keepWorktrees: z.boolean().optional(),
});

export function createRepositoryExperimentRoutes() {
  const app = new Hono();
  const startRun = new StartRepositoryExperimentRunUseCase();
  const executeRun = new ExecuteRepositoryExperimentRunV2UseCase();

  app.get("/", (c) => {
    return c.json({ repositories: listRegisteredExperimentRepositories() });
  });

  app.get("/:repositoryId/suites", async (c) => {
    const repositoryId = c.req.param("repositoryId");
    const repository = findRegisteredExperimentRepository(repositoryId);
    if (!repository) {
      return c.json({ error: `Repository not found: ${repositoryId}` }, 404);
    }

    try {
      const suites = await loadSuiteRegistry(repository);
      return c.json({ repository, suites: Object.values(suites) });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to load suites" },
        500,
      );
    }
  });

  app.get("/:repositoryId/experiments", async (c) => {
    const repositoryId = c.req.param("repositoryId");
    const repository = findRegisteredExperimentRepository(repositoryId);
    if (!repository) {
      return c.json({ error: `Repository not found: ${repositoryId}` }, 404);
    }

    try {
      const experiments = await listRepositoryExperiments(repository);
      return c.json({ repository, experiments });
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof Error ? err.message : "Failed to load experiments",
        },
        500,
      );
    }
  });

  app.get("/:repositoryId/experiments/:experimentId", async (c) => {
    const repositoryId = c.req.param("repositoryId");
    const experimentId = c.req.param("experimentId");
    const repository = findRegisteredExperimentRepository(repositoryId);
    if (!repository) {
      return c.json({ error: `Repository not found: ${repositoryId}` }, 404);
    }

    try {
      const detail = await getRepositoryExperiment(repository, experimentId);
      if (!detail) {
        return c.json(
          { error: `Experiment not found: ${experimentId}` },
          404,
        );
      }
      return c.json(detail);
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof Error ? err.message : "Failed to load experiment",
        },
        500,
      );
    }
  });

  app.post(
    "/:repositoryId/experiments/:experimentId/runs",
    zValidator("json", startExperimentRunSchema),
    async (c) => {
      const repositoryId = c.req.param("repositoryId");
      const experimentId = c.req.param("experimentId");
      const body = c.req.valid("json");
      const repository = findRegisteredExperimentRepository(repositoryId);
      if (!repository) {
        return c.json({ error: `Repository not found: ${repositoryId}` }, 404);
      }

      try {
        const run = await startRun.execute({
          repository,
          experimentId,
          before: body.before,
          after: body.after,
          model: body.model,
          keepWorktrees: body.keepWorktrees,
        });
        const { useCases } = getContainer();
        void executeRun.execute({
          repository,
          run,
          listDatasets: (projectId) => useCases.listDatasets.execute(projectId),
          getDataset: (datasetId) => useCases.getDataset.execute(datasetId),
        });
        return c.json({ run }, 202);
      } catch (err) {
        return c.json(
          {
            error:
              err instanceof Error
                ? err.message
                : "Failed to start experiment run",
          },
          500,
        );
      }
    },
  );

  app.get("/experiment-runs", async (c) => {
    const repositoryId = c.req.query("repositoryId")?.trim() || undefined;
    const limitRaw = c.req.query("limit");
    const offsetRaw = c.req.query("offset");
    const limit =
      limitRaw !== undefined && limitRaw !== "" ? Number(limitRaw) : undefined;
    const offset =
      offsetRaw !== undefined && offsetRaw !== ""
        ? Number(offsetRaw)
        : undefined;
    const runs = await listRepositoryExperimentRuns({
      repositoryId,
      limit: Number.isFinite(limit) ? limit : undefined,
      offset: Number.isFinite(offset) ? offset : undefined,
      includeLogs: false,
    });
    return c.json({ runs });
  });

  app.get("/experiment-runs/:runId", async (c) => {
    const runId = c.req.param("runId");
    const run = await getRepositoryExperimentRun(runId);
    if (!run) return c.json({ error: `Experiment run not found: ${runId}` }, 404);
    return c.json({ run });
  });

  return app;
}
