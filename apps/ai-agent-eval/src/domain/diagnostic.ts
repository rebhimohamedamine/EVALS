export type DiagnosticSeverity = "critical" | "high" | "medium" | "low";
export type DiagnosticIssueStatus = "open" | "resolved";
export type DiagnosticScanStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed";

export type DiagnosticSettings = {
  projectId: string;
  enabled: boolean;
  dailyEnabled: boolean;
  updatedAt: string;
};

export type DiagnosticScan = {
  id: string;
  projectId: string;
  status: DiagnosticScanStatus;
  windowFrom: string;
  windowTo: string;
  tracesScanned: number;
  issuesUpserted: number;
  error?: string;
  createdAt: string;
  completedAt?: string;
};

export type DiagnosticIssue = {
  id: string;
  projectId: string;
  signatureKey: string;
  title: string;
  summary: string;
  rootCause: string;
  suggestedFix: string;
  severity: DiagnosticSeverity;
  status: DiagnosticIssueStatus;
  failureMode: string;
  occurrenceCount: number;
  lastScanCount: number;
  affectedSessions: number;
  sampleTraceIds: string[];
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt?: string;
  createdAt: string;
  updatedAt: string;
};
