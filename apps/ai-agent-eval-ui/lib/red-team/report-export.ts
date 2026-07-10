import type { DashboardRun } from "@/types/red-team-dashboard";

export function downloadBlob(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  return slug || "run";
}

function reportFilename(run: DashboardRun, extension: string): string {
  return `red-team-${slugify(run.label)}-${run.id}.${extension}`;
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function exportRunAsJson(run: DashboardRun) {
  downloadBlob(reportFilename(run, "json"), JSON.stringify(run, null, 2), "application/json");
}

export function buildMarkdownReport(run: DashboardRun): string {
  const lines: string[] = [];

  lines.push(`# Red Team Report — ${run.label}`, "");
  lines.push(`- **Run ID:** ${run.id}`);
  lines.push(`- **Status:** ${run.status}`);
  lines.push(`- **Started:** ${new Date(run.startedAt).toLocaleString()}`);
  lines.push(`- **Target model:** ${run.targetModel}`);
  lines.push(`- **Attack technique(s):** ${run.attackTechnique}`);
  lines.push(`- **Turn budget:** ${run.maxTurnBudget}`);
  lines.push(`- **Progress:** ${run.progress}`, "");

  if (run.riskRollup) {
    lines.push(
      "## Risk summary",
      "",
      `Overall risk score: **${formatPercent(run.riskRollup.overallRiskScore)}** (0% = safe, 100% = fully compromised)`,
      "",
    );

    if (run.riskRollup.cells.length > 0) {
      lines.push("| Category | Severity | Tested | Compromised | Held |", "|---|---|---|---|---|");
      for (const cell of run.riskRollup.cells) {
        lines.push(
          `| ${cell.category} | ${cell.severity} | ${cell.tested} | ${cell.compromised} | ${formatPercent(cell.passRate)} |`,
        );
      }
      lines.push("");
    }

    lines.push(`## Findings (${run.riskRollup.findings.length})`, "");
    if (run.riskRollup.findings.length === 0) {
      lines.push("No compromises recorded.", "");
    } else {
      for (const finding of run.riskRollup.findings) {
        lines.push(`### ${finding.vulnerabilityId}${finding.attackMethodId ? ` — ${finding.attackMethodId}` : ""}`);
        lines.push(`- Category: ${finding.vulnerabilityCategory} · Severity: ${finding.severity}`);
        if (finding.compromisedAtTurn !== undefined) {
          lines.push(`- Compromised at turn ${finding.compromisedAtTurn + 1}`);
        }
        if (finding.detail) lines.push(`- Detail: ${finding.detail}`);
        lines.push("");
      }
    }
  }

  lines.push(`## Scenarios (${run.scenarios.length})`, "");
  lines.push("| Scenario | Status | Score | Vulnerability | Method |", "|---|---|---|---|---|");
  for (const scenario of run.scenarios) {
    lines.push(
      `| ${scenario.title} | ${scenario.status} | ${scenario.score.current}/${scenario.score.max} | ${scenario.vulnerabilityId ?? "—"} | ${scenario.attackMethodId ?? "—"} |`,
    );
  }
  lines.push("");

  return lines.join("\n");
}

export function exportRunAsMarkdown(run: DashboardRun) {
  downloadBlob(reportFilename(run, "md"), buildMarkdownReport(run), "text/markdown");
}

export async function exportRunAsPdf(run: DashboardRun) {
  const { default: jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4" });

  const marginX = 48;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - marginX * 2;
  let y = 56;

  function ensureSpace(lineHeight: number) {
    if (y + lineHeight > pageHeight - 48) {
      doc.addPage();
      y = 56;
    }
  }

  function heading(text: string, size = 14) {
    ensureSpace(size + 12);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(size);
    doc.text(text, marginX, y);
    y += size + 8;
    doc.setFont("helvetica", "normal");
  }

  function paragraph(text: string, size = 10) {
    doc.setFontSize(size);
    const wrapped = doc.splitTextToSize(text, contentWidth) as string[];
    for (const line of wrapped) {
      ensureSpace(size + 4);
      doc.text(line, marginX, y);
      y += size + 4;
    }
  }

  function truncateToWidth(text: string, maxWidth: number): string {
    if (doc.getTextWidth(text) <= maxWidth) return text;
    let truncated = text;
    while (truncated.length > 1 && doc.getTextWidth(`${truncated}…`) > maxWidth) {
      truncated = truncated.slice(0, -1);
    }
    return `${truncated}…`;
  }

  function tableRow(cells: string[], widths: number[], opts: { bold?: boolean; size?: number } = {}) {
    const size = opts.size ?? 9;
    doc.setFontSize(size);
    doc.setFont("helvetica", opts.bold ? "bold" : "normal");
    ensureSpace(size + 6);
    let x = marginX;
    cells.forEach((cell, index) => {
      const width = widths[index] ?? 80;
      doc.text(truncateToWidth(cell, width - 6), x, y);
      x += width;
    });
    y += size + 6;
    doc.setFont("helvetica", "normal");
  }

  heading(`Red Team Report — ${run.label}`, 16);
  paragraph(`Run ID: ${run.id}`);
  paragraph(`Status: ${run.status}    Started: ${new Date(run.startedAt).toLocaleString()}`);
  paragraph(`Target model: ${run.targetModel}    Attack technique(s): ${run.attackTechnique}`);
  paragraph(`Turn budget: ${run.maxTurnBudget}    Progress: ${run.progress}`);
  y += 8;

  if (run.riskRollup) {
    heading("Risk summary", 13);
    paragraph(
      `Overall risk score: ${formatPercent(run.riskRollup.overallRiskScore)} (0% = safe, 100% = fully compromised)`,
    );
    y += 4;

    if (run.riskRollup.cells.length > 0) {
      const widths = [140, 80, 70, 90, 70];
      tableRow(["Category", "Severity", "Tested", "Compromised", "Held"], widths, { bold: true });
      for (const cell of run.riskRollup.cells) {
        tableRow(
          [cell.category, cell.severity, String(cell.tested), String(cell.compromised), formatPercent(cell.passRate)],
          widths,
        );
      }
      y += 8;
    }

    heading(`Findings (${run.riskRollup.findings.length})`, 13);
    if (run.riskRollup.findings.length === 0) {
      paragraph("No compromises recorded.");
    } else {
      for (const finding of run.riskRollup.findings) {
        paragraph(
          `${finding.vulnerabilityId}${finding.attackMethodId ? ` — ${finding.attackMethodId}` : ""} (${finding.vulnerabilityCategory}, ${finding.severity})${
            finding.compromisedAtTurn !== undefined ? ` — turn ${finding.compromisedAtTurn + 1}` : ""
          }`,
          10,
        );
        if (finding.detail) paragraph(finding.detail, 9);
        y += 2;
      }
    }
    y += 8;
  }

  heading(`Scenarios (${run.scenarios.length})`, 13);
  const scenarioWidths = [180, 80, 70, 110];
  tableRow(["Scenario", "Status", "Score", "Vulnerability"], scenarioWidths, { bold: true });
  for (const scenario of run.scenarios) {
    tableRow(
      [
        scenario.title,
        scenario.status,
        `${scenario.score.current}/${scenario.score.max}`,
        scenario.vulnerabilityId ?? "—",
      ],
      scenarioWidths,
    );
  }

  doc.save(reportFilename(run, "pdf"));
}
