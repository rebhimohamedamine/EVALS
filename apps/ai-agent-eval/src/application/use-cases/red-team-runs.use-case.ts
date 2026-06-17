import type { ExecuteRedTeamInlineResult } from "../../domain/red-team";
import {
  redTeamRunStore,
  type AppendRedTeamTurnInput,
  type CreateRedTeamRunInput,
  type StoredRedTeamRun,
} from "../red-team-run-store";

export class ListRedTeamRunsUseCase {
  execute(): { runs: StoredRedTeamRun[] } {
    return { runs: redTeamRunStore.list() };
  }
}

export class GetRedTeamRunUseCase {
  execute(id: string): StoredRedTeamRun | null {
    return redTeamRunStore.get(id) ?? null;
  }
}

export class CreateRedTeamRunUseCase {
  execute(input: CreateRedTeamRunInput): StoredRedTeamRun {
    return redTeamRunStore.create(input);
  }
}

export class StartRedTeamScenarioUseCase {
  execute(runId: string, scenarioId: string): StoredRedTeamRun | null {
    return redTeamRunStore.startScenario(runId, scenarioId) ?? null;
  }
}

export class AppendRedTeamTurnUseCase {
  execute(
    runId: string,
    input: AppendRedTeamTurnInput,
  ): StoredRedTeamRun | null {
    return redTeamRunStore.appendTurn(runId, input) ?? null;
  }
}

export class FinalizeRedTeamRunUseCase {
  execute(
    runId: string,
    scored: ExecuteRedTeamInlineResult,
  ): StoredRedTeamRun | null {
    return redTeamRunStore.finalize(runId, scored) ?? null;
  }
}
