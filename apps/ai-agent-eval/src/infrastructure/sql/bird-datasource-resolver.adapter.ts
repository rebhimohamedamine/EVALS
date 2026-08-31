import type { BirdDatasourceResolverPort } from "../../domain/ports/bird-datasource-resolver.port";
import { resolveBirdSqliteDatabasePath } from "../benchmarks/bird-sqlite-path";

export class BirdDatasourceResolver implements BirdDatasourceResolverPort {
  resolveDatabasePath(params: {
    databaseId: string;
    rawPath: string;
  }): string | null {
    return resolveBirdSqliteDatabasePath({
      databaseId: params.databaseId,
      rawPath: params.rawPath,
    });
  }
}
