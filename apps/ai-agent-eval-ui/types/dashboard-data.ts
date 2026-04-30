export type ProjectOverviewStats = {
  evaluations: number;
  avgLatencyMs: number;
  passRate: number;
  activeMonitors: number;
};

export type ProjectActivity = {
  id: string;
  title: string;
  description: string;
  when: string;
};

export type ProjectLog = {
  id: string;
  timestamp: string;
  level: "info" | "warn" | "error";
  message: string;
  latencyMs: number;
  tokens: number;
  status: "success" | "degraded" | "failed";
};

export type PlaygroundCase = {
  id: string;
  title: string;
  input: string;
  output: string;
  score: number;
  updatedAt: string;
};

export type ExperimentRun = {
  id: string;
  name: string;
  variant: string;
  status: "running" | "completed" | "failed";
  score: number;
  createdAt: string;
};

export type AnnotationItem = {
  id: string;
  label: string;
  span: string;
  reviewer: string;
  priority: "low" | "medium" | "high";
  resolved: boolean;
  updatedAt: string;
};

export type DatasetItem = {
  id: string;
  name: string;
  kind: "text" | "chat" | "multimodal";
  rows: number;
  owner: string;
  updatedAt: string;
};

export type PromptItem = {
  id: string;
  name: string;
  category: "system" | "evaluation" | "routing";
  version: string;
  updatedAt: string;
  favorite: boolean;
};

export type MetricItem = {
  id: string;
  name: string;
  score: number;
  trend: "up" | "down" | "flat";
  updatedAt: string;
};

export type DocItem = {
  id: string;
  title: string;
  category: "Guides" | "SDK" | "API" | "Best Practices";
  description: string;
  readTime: string;
};

export type HelpTopic = {
  id: string;
  question: string;
  answer: string;
};
