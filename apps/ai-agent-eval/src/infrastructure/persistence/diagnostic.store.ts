import type postgres from "postgres";
import { v4 as uuidv4 } from "uuid";
import type {
  DiagnosticIssue,
  DiagnosticIssueStatus,
  DiagnosticScan,
  DiagnosticScanStatus,
  DiagnosticSettings,
  DiagnosticSeverity,
} from "../../domain/diagnostic";
import { toJsonValue } from "./postgres-helpers";

type SettingsRow = {
  project_id: string;
  enabled: boolean;
  daily_enabled: boolean;
  updated_at: Date;
};

type ScanRow = {
  id: string;
  project_id: string;
  status: string;
  window_from: Date;
  window_to: Date;
  traces_scanned: number;
  issues_upserted: number;
  error: string | null;
  created_at: Date;
  completed_at: Date | null;
};

type IssueRow = {
  id: string;
  project_id: string;
  signature_key: string;
  title: string;
  summary: string;
  root_cause: string;
  suggested_fix: string;
  severity: string;
  status: string;
  failure_mode: string;
  occurrence_count: number;
  last_scan_count: number;
  affected_sessions: number;
  sample_trace_ids: unknown;
  first_seen_at: Date;
  last_seen_at: Date;
  resolved_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

function rowToSettings(row: SettingsRow): DiagnosticSettings {
  return {
    projectId: row.project_id,
    enabled: row.enabled,
    dailyEnabled: row.daily_enabled,
    updatedAt: row.updated_at.toISOString(),
  };
}

function rowToScan(row: ScanRow): DiagnosticScan {
  return {
    id: row.id,
    projectId: row.project_id,
    status: row.status as DiagnosticScanStatus,
    windowFrom: row.window_from.toISOString(),
    windowTo: row.window_to.toISOString(),
    tracesScanned: row.traces_scanned,
    issuesUpserted: row.issues_upserted,
    error: row.error ?? undefined,
    createdAt: row.created_at.toISOString(),
    completedAt: row.completed_at?.toISOString(),
  };
}

function parseSampleIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function rowToIssue(row: IssueRow): DiagnosticIssue {
  return {
    id: row.id,
    projectId: row.project_id,
    signatureKey: row.signature_key,
    title: row.title,
    summary: row.summary,
    rootCause: row.root_cause,
    suggestedFix: row.suggested_fix,
    severity: row.severity as DiagnosticSeverity,
    status: row.status as DiagnosticIssueStatus,
    failureMode: row.failure_mode,
    occurrenceCount: row.occurrence_count,
    lastScanCount: row.last_scan_count,
    affectedSessions: row.affected_sessions,
    sampleTraceIds: parseSampleIds(row.sample_trace_ids),
    firstSeenAt: row.first_seen_at.toISOString(),
    lastSeenAt: row.last_seen_at.toISOString(),
    resolvedAt: row.resolved_at?.toISOString(),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class DiagnosticStore {
  constructor(private readonly sql: postgres.Sql) {}

  async getSettings(projectId: string): Promise<DiagnosticSettings> {
    const rows = await this.sql<SettingsRow[]>`
      SELECT * FROM diagnostic_settings WHERE project_id = ${projectId} LIMIT 1
    `;
    if (rows[0]) return rowToSettings(rows[0]);
    return {
      projectId,
      enabled: false,
      dailyEnabled: false,
      updatedAt: new Date().toISOString(),
    };
  }

  async upsertSettings(input: {
    projectId: string;
    enabled?: boolean;
    dailyEnabled?: boolean;
  }): Promise<DiagnosticSettings> {
    const existing = await this.getSettings(input.projectId);
    const enabled = input.enabled ?? existing.enabled;
    const dailyEnabled = input.dailyEnabled ?? existing.dailyEnabled;
    const updatedAt = new Date().toISOString();
    await this.sql`
      INSERT INTO diagnostic_settings (project_id, enabled, daily_enabled, updated_at)
      VALUES (${input.projectId}, ${enabled}, ${dailyEnabled}, ${updatedAt})
      ON CONFLICT (project_id) DO UPDATE SET
        enabled = EXCLUDED.enabled,
        daily_enabled = EXCLUDED.daily_enabled,
        updated_at = EXCLUDED.updated_at
    `;
    return { projectId: input.projectId, enabled, dailyEnabled, updatedAt };
  }

  async listDailyEnabledProjectIds(): Promise<string[]> {
    const rows = await this.sql<{ project_id: string }[]>`
      SELECT project_id
      FROM diagnostic_settings
      WHERE enabled = TRUE AND daily_enabled = TRUE
    `;
    return rows.map((row) => row.project_id);
  }

  async createScan(input: {
    projectId: string;
    windowFrom: string;
    windowTo: string;
  }): Promise<DiagnosticScan> {
    const scan: DiagnosticScan = {
      id: uuidv4(),
      projectId: input.projectId,
      status: "pending",
      windowFrom: input.windowFrom,
      windowTo: input.windowTo,
      tracesScanned: 0,
      issuesUpserted: 0,
      createdAt: new Date().toISOString(),
    };
    await this.sql`
      INSERT INTO diagnostic_scans (
        id, project_id, status, window_from, window_to,
        traces_scanned, issues_upserted, created_at
      ) VALUES (
        ${scan.id}, ${scan.projectId}, ${scan.status},
        ${scan.windowFrom}, ${scan.windowTo},
        ${scan.tracesScanned}, ${scan.issuesUpserted}, ${scan.createdAt}
      )
    `;
    return scan;
  }

  async updateScan(
    id: string,
    patch: Partial<
      Pick<
        DiagnosticScan,
        "status" | "tracesScanned" | "issuesUpserted" | "error" | "completedAt"
      >
    >,
  ): Promise<void> {
    const rows = await this.sql<ScanRow[]>`
      SELECT * FROM diagnostic_scans WHERE id = ${id} LIMIT 1
    `;
    const current = rows[0];
    if (!current) return;
    await this.sql`
      UPDATE diagnostic_scans SET
        status = ${patch.status ?? current.status},
        traces_scanned = ${patch.tracesScanned ?? current.traces_scanned},
        issues_upserted = ${patch.issuesUpserted ?? current.issues_upserted},
        error = ${patch.error === undefined ? current.error : patch.error},
        completed_at = ${
          patch.completedAt === undefined
            ? current.completed_at
            : patch.completedAt
        }
      WHERE id = ${id}
    `;
  }

  async listScans(projectId: string, limit = 20): Promise<DiagnosticScan[]> {
    const rows = await this.sql<ScanRow[]>`
      SELECT * FROM diagnostic_scans
      WHERE project_id = ${projectId}
      ORDER BY created_at DESC
      LIMIT ${limit}
    `;
    return rows.map(rowToScan);
  }

  async getScan(id: string): Promise<DiagnosticScan | null> {
    const rows = await this.sql<ScanRow[]>`
      SELECT * FROM diagnostic_scans WHERE id = ${id} LIMIT 1
    `;
    return rows[0] ? rowToScan(rows[0]) : null;
  }

  async listIssues(input: {
    projectId: string;
    status?: DiagnosticIssueStatus;
    limit?: number;
  }): Promise<DiagnosticIssue[]> {
    const limit = input.limit ?? 100;
    const rows = input.status
      ? await this.sql<IssueRow[]>`
          SELECT * FROM diagnostic_issues
          WHERE project_id = ${input.projectId} AND status = ${input.status}
          ORDER BY last_seen_at DESC
          LIMIT ${limit}
        `
      : await this.sql<IssueRow[]>`
          SELECT * FROM diagnostic_issues
          WHERE project_id = ${input.projectId}
          ORDER BY
            CASE status WHEN 'open' THEN 0 ELSE 1 END,
            last_seen_at DESC
          LIMIT ${limit}
        `;
    return rows.map(rowToIssue);
  }

  async getIssue(id: string): Promise<DiagnosticIssue | null> {
    const rows = await this.sql<IssueRow[]>`
      SELECT * FROM diagnostic_issues WHERE id = ${id} LIMIT 1
    `;
    return rows[0] ? rowToIssue(rows[0]) : null;
  }

  async findIssueBySignature(
    projectId: string,
    signatureKey: string,
  ): Promise<DiagnosticIssue | null> {
    const rows = await this.sql<IssueRow[]>`
      SELECT * FROM diagnostic_issues
      WHERE project_id = ${projectId} AND signature_key = ${signatureKey}
      LIMIT 1
    `;
    return rows[0] ? rowToIssue(rows[0]) : null;
  }

  async upsertIssue(issue: DiagnosticIssue): Promise<DiagnosticIssue> {
    await this.sql`
      INSERT INTO diagnostic_issues (
        id, project_id, signature_key, title, summary, root_cause, suggested_fix,
        severity, status, failure_mode, occurrence_count, last_scan_count,
        affected_sessions, sample_trace_ids, first_seen_at, last_seen_at,
        resolved_at, created_at, updated_at
      ) VALUES (
        ${issue.id}, ${issue.projectId}, ${issue.signatureKey}, ${issue.title},
        ${issue.summary}, ${issue.rootCause}, ${issue.suggestedFix},
        ${issue.severity}, ${issue.status}, ${issue.failureMode},
        ${issue.occurrenceCount}, ${issue.lastScanCount}, ${issue.affectedSessions},
        ${this.sql.json(toJsonValue(issue.sampleTraceIds))},
        ${issue.firstSeenAt}, ${issue.lastSeenAt},
        ${issue.resolvedAt ?? null}, ${issue.createdAt}, ${issue.updatedAt}
      )
      ON CONFLICT (project_id, signature_key) DO UPDATE SET
        title = EXCLUDED.title,
        summary = EXCLUDED.summary,
        root_cause = EXCLUDED.root_cause,
        suggested_fix = EXCLUDED.suggested_fix,
        severity = EXCLUDED.severity,
        status = CASE
          WHEN diagnostic_issues.status = 'resolved' THEN 'open'
          ELSE diagnostic_issues.status
        END,
        failure_mode = EXCLUDED.failure_mode,
        occurrence_count = EXCLUDED.occurrence_count,
        last_scan_count = EXCLUDED.last_scan_count,
        affected_sessions = EXCLUDED.affected_sessions,
        sample_trace_ids = EXCLUDED.sample_trace_ids,
        last_seen_at = EXCLUDED.last_seen_at,
        resolved_at = NULL,
        updated_at = EXCLUDED.updated_at
    `;
    const saved = await this.findIssueBySignature(
      issue.projectId,
      issue.signatureKey,
    );
    return saved ?? issue;
  }

  async setIssueStatus(
    id: string,
    status: DiagnosticIssueStatus,
  ): Promise<DiagnosticIssue | null> {
    const now = new Date().toISOString();
    await this.sql`
      UPDATE diagnostic_issues SET
        status = ${status},
        resolved_at = ${status === "resolved" ? now : null},
        updated_at = ${now}
      WHERE id = ${id}
    `;
    return this.getIssue(id);
  }
}
