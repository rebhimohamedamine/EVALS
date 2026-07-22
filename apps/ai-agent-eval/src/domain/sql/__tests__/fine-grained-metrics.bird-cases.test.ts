import { describe, expect, it } from "vitest";
import { extractSqlStructure } from "../sql-structure";
import { computeSetF1 } from "../set-f1";

/**
 * End-to-end validation against the two real BIRD cases hand-computed in the fine-grained
 * SQL metrics plan (run fd529222-66bd-4289-a188-b689b7175e29). This is what WS-6's backfill
 * job would output for these two cases — asserted here against the by-hand derivation so a
 * future change to the extractor is caught if it drifts from the plan's numbers.
 */
function scoreCase(goldSql: string, predictedSql: string) {
  const gold = extractSqlStructure(goldSql);
  const predicted = extractSqlStructure(predictedSql);
  return {
    tables: computeSetF1(predicted.tables, gold.tables),
    columns: computeSetF1(predicted.columns, gold.columns),
    joinKeys: computeSetF1(predicted.joinKeys, gold.joinKeys),
    predicates: computeSetF1(predicted.predicates, gold.predicates),
  };
}

describe("fine-grained SQL metrics on real BIRD cases", () => {
  it("superhero__723: a structurally perfect prediction scores 1.0 on every subtask", () => {
    const scores = scoreCase(
      `SELECT COUNT(T1.id) FROM superhero AS T1
       INNER JOIN hero_power AS T2 ON T1.id = T2.hero_id
       INNER JOIN superpower AS T3 ON T2.power_id = T3.id
       INNER JOIN colour AS T4 ON T1.eye_colour_id = T4.id
       WHERE T3.power_name = 'Agility' AND T4.colour = 'Blue'`,
      `SELECT count(*)
       FROM superhero s
       JOIN colour c ON s.eye_colour_id = c.id
       JOIN hero_power hp ON s.id = hp.hero_id
       JOIN superpower sp ON hp.power_id = sp.id
       WHERE c.colour = 'Blue' AND sp.power_name = 'Agility'`,
    );

    expect(scores.tables.f1).toBe(1);
    expect(scores.columns.f1).toBe(1);
    expect(scores.joinKeys.f1).toBe(1);
    expect(scores.predicates.f1).toBe(1);

    const newPackAverage =
      (1 /* execution_accuracy, already known from the stored run */ +
        scores.tables.f1 +
        scores.columns.f1 +
        scores.joinKeys.f1 +
        scores.predicates.f1) /
      5;
    expect(newPackAverage).toBe(1);
  });

  it("financial__89: a query that never attempts the join or filters scores near zero on every subtask but tables", () => {
    const scores = scoreCase(
      `SELECT COUNT(T2.account_id) FROM district AS T1
       INNER JOIN account AS T2 ON T1.district_id = T2.district_id
       WHERE T1.A3 = 'east Bohemia' AND T2.frequency = 'POPLATEK PO OBRATU'`,
      `SELECT 'account' as tbl, COUNT(*) as cnt FROM account
       UNION ALL SELECT 'card', COUNT(*) FROM card
       UNION ALL SELECT 'client', COUNT(*) FROM client
       UNION ALL SELECT 'di', COUNT(*) FROM di
       UNION ALL SELECT 'disp', COUNT(*) FROM disp
       UNION ALL SELECT 'loan', COUNT(*) FROM loan
       UNION ALL SELECT 'order', COUNT(*) FROM "order"
       UNION ALL SELECT 'trans', COUNT(*) FROM trans`,
    );

    expect(scores.tables.f1).toBeCloseTo(0.2, 10);
    expect(scores.columns.f1).toBe(0);
    expect(scores.joinKeys.f1).toBe(0);
    expect(scores.predicates.f1).toBe(0);

    const newPackAverage =
      (0 /* execution_accuracy, already known to fail from the stored run */ +
        scores.tables.f1 +
        scores.columns.f1 +
        scores.joinKeys.f1 +
        scores.predicates.f1) /
      5;
    expect(newPackAverage).toBeCloseTo(0.04, 10);
  });
});
