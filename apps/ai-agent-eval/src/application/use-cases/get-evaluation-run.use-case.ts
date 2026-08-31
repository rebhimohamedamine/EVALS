import type { EvaluationRun, EvaluationRunId } from "../../domain/evaluation";
import type { EvaluationRepository } from "../../domain/ports/evaluation-repository.port";
import {
  EvaluationRunNotFoundError,
  EvaluationRunNotStoppableError,
} from "../evaluation-errors";

export class GetEvaluationRunUseCase {
  constructor(private readonly evalRepo: EvaluationRepository) {}

  async execute(id: EvaluationRunId): Promise<EvaluationRun> {
    const run = await this.evalRepo.findRunById(id);
    if (!run) throw new EvaluationRunNotFoundError(id);
    return run;
  }

  /** Marks a run "stopped" when its execution was interrupted outside the
   *  backend's control (e.g. a client-executed benchmark script killed with
   *  Ctrl+C) — nothing else ever calls updateRunStatus for such a run, so
   *  without this it shows "running" forever. Only valid from a
   *  non-terminal status. */
  async stop(id: EvaluationRunId): Promise<EvaluationRun> {
    const run = await this.execute(id);
    if (run.status !== "pending" && run.status !== "running") {
      throw new EvaluationRunNotStoppableError(id, run.status);
    }
    const completedAt = new Date();
    await this.evalRepo.updateRunStatus(id, "stopped", { completedAt });
    return { ...run, status: "stopped", completedAt };
  }

  /** Marks a run "running" again when a client resumes scoring into it. */
  async resume(id: EvaluationRunId): Promise<EvaluationRun> {
    const run = await this.execute(id);
    if (run.status === "running") return run;
    const startedAt = new Date();
    await this.evalRepo.updateRunStatus(id, "running", { startedAt });
    return { ...run, status: "running", startedAt, completedAt: null };
  }
}
