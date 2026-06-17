import type { StoredRedTeamRun } from "../red-team-run";

export interface RedTeamRunRepository {
  save(run: StoredRedTeamRun): Promise<void>;
  findById(id: string): Promise<StoredRedTeamRun | null>;
  list(): Promise<StoredRedTeamRun[]>;
}
