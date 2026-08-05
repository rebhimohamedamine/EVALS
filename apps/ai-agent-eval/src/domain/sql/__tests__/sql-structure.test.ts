import { describe, expect, it } from "vitest";
import {
  extractSqlStructure,
  extractSqlStructureAuto,
  isReadOnlySqlSyntax,
  validateSqlSyntax,
} from "../sql-structure";

describe("extractSqlStructure", () => {
  it("resolves aliases to base tables regardless of alias letters or join order", () => {
    const gold = extractSqlStructure(
      `SELECT COUNT(T1.id) FROM superhero AS T1
       INNER JOIN hero_power AS T2 ON T1.id = T2.hero_id
       INNER JOIN superpower AS T3 ON T2.power_id = T3.id
       INNER JOIN colour AS T4 ON T1.eye_colour_id = T4.id
       WHERE T3.power_name = 'Agility' AND T4.colour = 'Blue'`,
    );
    const predicted = extractSqlStructure(
      `SELECT count(*)
       FROM superhero s
       JOIN colour c ON s.eye_colour_id = c.id
       JOIN hero_power hp ON s.id = hp.hero_id
       JOIN superpower sp ON hp.power_id = sp.id
       WHERE c.colour = 'Blue' AND sp.power_name = 'Agility'`,
    );

    expect(gold.tables).toEqual(new Set(["superhero", "hero_power", "superpower", "colour"]));
    expect(predicted.tables).toEqual(gold.tables);

    expect(predicted.columns).toEqual(gold.columns);
    expect(gold.columns).toEqual(
      new Set([
        "superhero.id",
        "superhero.eye_colour_id",
        "hero_power.hero_id",
        "hero_power.power_id",
        "superpower.id",
        "superpower.power_name",
        "colour.id",
        "colour.colour",
      ]),
    );

    expect(predicted.joinKeys).toEqual(gold.joinKeys);
    expect(gold.joinKeys).toEqual(
      new Set([
        "hero_power.hero_id=superhero.id",
        "hero_power.power_id=superpower.id",
        "colour.id=superhero.eye_colour_id",
      ]),
    );

    expect(predicted.predicates).toEqual(gold.predicates);
    expect(gold.predicates).toEqual(new Set(["superpower.power_name=Agility", "colour.colour=Blue"]));
  });

  it("merges every UNION ALL branch's tables, even ones with no alias", () => {
    const predicted = extractSqlStructure(
      `SELECT 'account' as tbl, COUNT(*) as cnt FROM account
       UNION ALL SELECT 'card', COUNT(*) FROM card
       UNION ALL SELECT 'client', COUNT(*) FROM client
       UNION ALL SELECT 'di', COUNT(*) FROM di
       UNION ALL SELECT 'disp', COUNT(*) FROM disp
       UNION ALL SELECT 'loan', COUNT(*) FROM loan
       UNION ALL SELECT 'order', COUNT(*) FROM "order"
       UNION ALL SELECT 'trans', COUNT(*) FROM trans`,
    );

    expect(predicted.tables).toEqual(
      new Set(["account", "card", "client", "di", "disp", "loan", "order", "trans"]),
    );
    expect(predicted.columns).toEqual(new Set());
    expect(predicted.joinKeys).toEqual(new Set());
    expect(predicted.predicates).toEqual(new Set());
  });

  it("finds the gold join and both predicates for the matching hand-computed case", () => {
    const gold = extractSqlStructure(
      `SELECT COUNT(T2.account_id) FROM district AS T1
       INNER JOIN account AS T2 ON T1.district_id = T2.district_id
       WHERE T1.A3 = 'east Bohemia' AND T2.frequency = 'POPLATEK PO OBRATU'`,
    );

    expect(gold.tables).toEqual(new Set(["district", "account"]));
    expect(gold.columns).toEqual(
      new Set([
        "account.account_id",
        "district.district_id",
        "account.district_id",
        "district.a3",
        "account.frequency",
      ]),
    );
    expect(gold.joinKeys).toEqual(new Set(["account.district_id=district.district_id"]));
    expect(gold.predicates).toEqual(
      new Set(["district.a3=east Bohemia", "account.frequency=POPLATEK PO OBRATU"]),
    );
  });

  it("handles a non-equality (>) predicate and COUNT(DISTINCT ...)", () => {
    const gold = extractSqlStructure(
      `SELECT COUNT(DISTINCT T2.School) FROM satscores AS T1
       INNER JOIN schools AS T2 ON T1.cds = T2.CDSCode
       WHERE T2.Virtual = 'F' AND T1.AvgScrMath > 400`,
    );

    expect(gold.tables).toEqual(new Set(["satscores", "schools"]));
    expect(gold.columns).toEqual(
      new Set(["schools.school", "satscores.cds", "schools.cdscode", "schools.virtual", "satscores.avgscrmath"]),
    );
    expect(gold.joinKeys).toEqual(new Set(["satscores.cds=schools.cdscode"]));
    expect(gold.predicates).toEqual(new Set(["schools.virtual=F", "satscores.avgscrmath>400"]));
  });

  it("normalizes a reversed literal/column comparison by flipping the operator", () => {
    const structure = extractSqlStructure(`SELECT * FROM orders AS o WHERE 400 < o.total`);
    expect(structure.predicates).toEqual(new Set(["orders.total>400"]));
  });

  it("treats an unaliased single-table query's unqualified columns as belonging to that table", () => {
    const structure = extractSqlStructure(`SELECT id, name FROM widgets WHERE status = 'active'`);
    expect(structure.tables).toEqual(new Set(["widgets"]));
    expect(structure.columns).toEqual(new Set(["widgets.id", "widgets.name", "widgets.status"]));
    expect(structure.predicates).toEqual(new Set(["widgets.status=active"]));
  });
});

describe("validateSqlSyntax", () => {
  it("rejects balanced but malformed SQL", () => {
    const result = validateSqlSyntax("SELECT FROM widgets WHERE");

    expect(result.valid).toBe(false);
  });

  it("accepts valid SQL using the first compatible dialect", () => {
    const result = validateSqlSyntax(
      "SELECT id, COUNT(*) OVER (PARTITION BY status) FROM widgets",
    );

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(["sqlite", "postgresql", "mysql"]).toContain(result.dialect);
    }
  });

  it("rejects a mutating statement hidden after a select", () => {
    expect(
      isReadOnlySqlSyntax("WITH active AS (SELECT id FROM widgets) SELECT * FROM active"),
    ).toBe(true);
    expect(isReadOnlySqlSyntax("SELECT 1; DELETE FROM widgets")).toBe(false);
  });
});

describe("extractSqlStructureAuto", () => {
  it("falls back to a dialect that can parse a window function the sqlite grammar rejects", () => {
    const sql = `SELECT CharterNum, AvgScrWrite, RANK() OVER (ORDER BY AvgScrWrite DESC) AS WritingScoreRank
      FROM schools AS T1 INNER JOIN satscores AS T2 ON T1.CDSCode = T2.cds
      WHERE T2.AvgScrWrite > 499 AND CharterNum is not null`;
    expect(() => extractSqlStructure(sql, "sqlite")).toThrow();
    const structure = extractSqlStructureAuto(sql);
    expect(structure.tables).toEqual(new Set(["schools", "satscores"]));
    expect(structure.joinKeys).toEqual(new Set(["satscores.cds=schools.cdscode"]));
  });

  it("still parses plain sqlite SQL on the first attempt", () => {
    const structure = extractSqlStructureAuto(`SELECT id FROM widgets WHERE status = 'active'`);
    expect(structure.tables).toEqual(new Set(["widgets"]));
  });

  it("throws when no dialect can parse the input", () => {
    expect(() => extractSqlStructureAuto("not even close to sql (((")).toThrow();
  });
});
