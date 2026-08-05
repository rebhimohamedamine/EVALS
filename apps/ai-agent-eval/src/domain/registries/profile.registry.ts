export type ProfileDefinition = {
  id: string;
  extractors: string[];
  metricPacks?: string[];
};

const profiles: ProfileDefinition[] = [
  {
    id: "default",
    extractors: ["finalAnswer"],
    metricPacks: ["exact-match"],
  },
  {
    id: "comprehensive",
    extractors: ["sql", "finalAnswer", "toolCalls"],
    metricPacks: ["agent"],
  },
];

export class ProfileRegistry {
  private static readonly items = new Map(
    profiles.map((profile) => [profile.id, profile]),
  );

  static get(id: string): ProfileDefinition | undefined {
    return this.items.get(id);
  }

  static list(): ProfileDefinition[] {
    return [...this.items.values()];
  }
}
