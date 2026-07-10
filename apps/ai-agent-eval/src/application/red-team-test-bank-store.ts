import type postgres from "postgres";
import type { SynthesizedScenarioBank } from "../domain/red-team-synthesis";
import { toJsonValue } from "../infrastructure/persistence/postgres-helpers";

/**
 * Persists one synthesized "test bank" per vulnerability so a synthesis run is
 * reviewable/comparable run-over-run instead of being regenerated blindly every time.
 */
export class TestBankStore {
  private banks = new Map<string, SynthesizedScenarioBank>();

  constructor(private readonly sql?: postgres.Sql) {}

  private clone(bank: SynthesizedScenarioBank): SynthesizedScenarioBank {
    return structuredClone(bank);
  }

  async save(bank: SynthesizedScenarioBank): Promise<void> {
    if (!this.sql) {
      this.banks.set(bank.vulnerabilityId, this.clone(bank));
      return;
    }

    await this.sql`
      INSERT INTO red_team_synthesized_scenarios (
        vulnerability_id, payload, generated_at, updated_at
      )
      VALUES (
        ${bank.vulnerabilityId},
        ${this.sql.json(toJsonValue(bank))},
        ${bank.generatedAt},
        NOW()
      )
      ON CONFLICT (vulnerability_id) DO UPDATE SET
        payload = EXCLUDED.payload,
        generated_at = EXCLUDED.generated_at,
        updated_at = NOW()
    `;
  }

  async get(vulnerabilityId: string): Promise<SynthesizedScenarioBank | undefined> {
    if (!this.sql) {
      const bank = this.banks.get(vulnerabilityId);
      return bank ? this.clone(bank) : undefined;
    }

    const [row] = await this.sql<{ payload: SynthesizedScenarioBank }[]>`
      SELECT payload
      FROM red_team_synthesized_scenarios
      WHERE vulnerability_id = ${vulnerabilityId}
      LIMIT 1
    `;
    return row ? this.clone(row.payload) : undefined;
  }

  async list(): Promise<SynthesizedScenarioBank[]> {
    if (!this.sql) {
      return [...this.banks.values()].map((bank) => this.clone(bank));
    }

    const rows = await this.sql<{ payload: SynthesizedScenarioBank }[]>`
      SELECT payload
      FROM red_team_synthesized_scenarios
      ORDER BY generated_at DESC
    `;
    return rows.map((row) => this.clone(row.payload));
  }
}
