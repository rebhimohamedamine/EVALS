export interface BirdDatasourceResolverPort {
  resolveDatabasePath(params: {
    databaseId: string;
    rawPath: string;
  }): string | null;
}
