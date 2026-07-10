export type Project = {
  id: string;
  name: string;
  isSample: boolean;
  logStreams: number;
  experiments: number;
  lastModified: string;
  created: string;
  owner: string;
  bookmarked?: boolean;
};
