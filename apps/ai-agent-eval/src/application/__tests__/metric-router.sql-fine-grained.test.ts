import { describe, expect, it } from "vitest";
import { executeResolvedMetrics } from "../metric-router";
import {
  EMPTY_METRICS_CONFIG,
  type DatasetExample,
  type DatasetExampleId,
  type DatasetId,
} from "../../domain/evaluation";

function buildExample(metadata: Record<string, unknown>, goldenOutput: string): DatasetExample {
  return {
    id: "example-1" as DatasetExampleId,
    datasetId: "dataset-1" as DatasetId,
    versionId: null,
    input: "question",
    output: null,
    context: null,
    goldenOutput,
    metadata,
    createdAt: new Date(0),
  };
}

const FINE_GRAINED_SQL_METRICS = [
  "table_retrieval_f1",
  "column_mapping_f1",
  "join_key_f1",
  "domain_knowledge_f1",
] as const;

function metricsByName(results: Awaited<ReturnType<typeof executeResolvedMetrics>>) {
  return new Map(results.map((result) => [result.metric, result]));
}

describe("executeResolvedMetrics — fine-grained SQL metrics (real dispatch path)", () => {
  it("scores superhero__723 at 1.0 on every subtask through the actual registry dispatch", async () => {
    const goldSql = `SELECT COUNT(T1.id) FROM superhero AS T1
      INNER JOIN hero_power AS T2 ON T1.id = T2.hero_id
      INNER JOIN superpower AS T3 ON T2.power_id = T3.id
      INNER JOIN colour AS T4 ON T1.eye_colour_id = T4.id
      WHERE T3.power_name = 'Agility' AND T4.colour = 'Blue'`;
    const predictedSql = `SELECT count(*)
      FROM superhero s
      JOIN colour c ON s.eye_colour_id = c.id
      JOIN hero_power hp ON s.id = hp.hero_id
      JOIN superpower sp ON hp.power_id = sp.id
      WHERE c.colour = 'Blue' AND sp.power_name = 'Agility'`;

    const results = await executeResolvedMetrics({
      goldenOutput: goldSql,
      agentOutput: predictedSql,
      legacyConfig: { ...EMPTY_METRICS_CONFIG, sql: FINE_GRAINED_SQL_METRICS },
      artifacts: { rawResponse: predictedSql, sql: predictedSql },
      example: buildExample({ birdGroundTruthSql: goldSql }, goldSql),
    });

    const byName = metricsByName(results);
    for (const metric of FINE_GRAINED_SQL_METRICS) {
      const result = byName.get(metric);
      expect(result?.score).toBe(1);
      expect(result?.passed).toBe(true);
      expect(result?.category).toBe("sql");
    }
    expect(byName.get("join_key_f1")?.details?.goldOnly).toEqual([]);
  });

  it("scores financial__89 as a near-total miss with a diagnostic set-difference payload", async () => {
    const goldSql = `SELECT COUNT(T2.account_id) FROM district AS T1
      INNER JOIN account AS T2 ON T1.district_id = T2.district_id
      WHERE T1.A3 = 'east Bohemia' AND T2.frequency = 'POPLATEK PO OBRATU'`;
    const predictedSql = `SELECT 'account' as tbl, COUNT(*) as cnt FROM account
      UNION ALL SELECT 'card', COUNT(*) FROM card
      UNION ALL SELECT 'client', COUNT(*) FROM client
      UNION ALL SELECT 'di', COUNT(*) FROM di
      UNION ALL SELECT 'disp', COUNT(*) FROM disp
      UNION ALL SELECT 'loan', COUNT(*) FROM loan
      UNION ALL SELECT 'order', COUNT(*) FROM "order"
      UNION ALL SELECT 'trans', COUNT(*) FROM trans`;

    const results = await executeResolvedMetrics({
      goldenOutput: goldSql,
      agentOutput: predictedSql,
      legacyConfig: { ...EMPTY_METRICS_CONFIG, sql: FINE_GRAINED_SQL_METRICS },
      artifacts: { rawResponse: predictedSql, sql: predictedSql },
      example: buildExample({ birdGroundTruthSql: goldSql }, goldSql),
    });

    const byName = metricsByName(results);
    expect(byName.get("table_retrieval_f1")?.score).toBeCloseTo(0.2, 10);
    expect(byName.get("column_mapping_f1")?.score).toBe(0);
    expect(byName.get("join_key_f1")?.score).toBe(0);
    expect(byName.get("domain_knowledge_f1")?.score).toBe(0);

    const joinKeyResult = byName.get("join_key_f1");
    expect(joinKeyResult?.passed).toBe(false);
    expect(joinKeyResult?.details?.goldOnly).toEqual(["account.district_id=district.district_id"]);
  });

  it("reports missing predicted SQL as a scored-zero result rather than throwing", async () => {
    const goldSql = `SELECT id FROM widgets WHERE status = 'active'`;
    const results = await executeResolvedMetrics({
      goldenOutput: goldSql,
      agentOutput: "",
      legacyConfig: { ...EMPTY_METRICS_CONFIG, sql: ["domain_knowledge_f1"] },
      artifacts: { rawResponse: "" },
      example: buildExample({ birdGroundTruthSql: goldSql }, goldSql),
    });

    const result = metricsByName(results).get("domain_knowledge_f1");
    expect(result?.score).toBe(0);
    expect(result?.detail).toBe("missing predicted SQL");
  });
});
