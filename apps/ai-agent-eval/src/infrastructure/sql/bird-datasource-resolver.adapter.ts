import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { BirdDatasourceResolverPort } from "../../domain/ports/bird-datasource-resolver.port";

function datasourceRoots(): string[] {
  const roots = [
    process.env["BIRD_SQLITE_ROOT"],
    process.env["BIRD_DATASET_ROOT"],
    process.env["BIRD_DB_ROOT"],
    process.env["BIRD_DATASOURCE_ROOT"],
    process.env["QWERY_EVAL_BIRD_ROOT"],
    resolve(
      process.cwd(),
      "..",
      "..",
      "..",
      "another-qwery",
      "qwery-core",
      "packages",
      "agent-factory-sdk",
      "evals-regression",
      "data",
      "bird-mini-dev",
      "minidev",
      "MINIDEV",
    ),
    resolve(
      process.cwd(),
      "..",
      "..",
      "..",
      "qwery-core",
      "packages",
      "agent-factory-sdk",
      "evals-regression",
      "data",
      "bird-mini-dev",
      "minidev",
      "MINIDEV",
    ),
  ];

  return [...new Set(roots.filter((root): root is string => Boolean(root)))];
}

export class BirdDatasourceResolver implements BirdDatasourceResolverPort {
  resolveDatabasePath(params: {
    databaseId: string;
    rawPath: string;
  }): string | null {
    const candidates = [
      params.rawPath,
      ...datasourceRoots().map((root) =>
        resolve(
          root,
          "dev_databases",
          params.databaseId,
          `${params.databaseId}.sqlite`,
        ),
      ),
    ].filter(Boolean);

    return candidates.find((candidate) => existsSync(candidate)) ?? null;
  }
}
