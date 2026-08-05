import type { EvaluationRun } from "../../domain/evaluation";
import type {
  EvaluationRepository,
  ListRunsFilter,
} from "../../domain/ports/evaluation-repository.port";

export class ListEvaluationRunsUseCase {
  constructor(private readonly evalRepo: EvaluationRepository) {}

  async execute(filter?: ListRunsFilter): Promise<EvaluationRun[]> {
    return this.evalRepo.listRuns(filter);
  }
}
