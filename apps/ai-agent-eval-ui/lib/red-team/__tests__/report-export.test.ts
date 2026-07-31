import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildMarkdownReport,
  downloadBlob,
  exportRunAsJson,
  exportRunAsMarkdown,
  exportRunAsPdf,
} from "@/lib/red-team/report-export";
import type { DashboardRun } from "@/types/red-team-dashboard";

const { pdfInstances } = vi.hoisted(() => ({
  pdfInstances: [] as Array<{ calls: Array<{ method: string; args: unknown[] }> }>,
}));

vi.mock("jspdf", () => {
  class MockJsPDF {
    calls: Array<{ method: string; args: unknown[] }> = [];
    internal = { pageSize: { getWidth: () => 595, getHeight: () => 260 } };

    constructor(options: unknown) {
      this.calls.push({ method: "constructor", args: [options] });
      pdfInstances.push(this);
    }

    setFont(...args: unknown[]) {
      this.calls.push({ method: "setFont", args });
    }

    setFontSize(...args: unknown[]) {
      this.calls.push({ method: "setFontSize", args });
    }

    text(...args: unknown[]) {
      this.calls.push({ method: "text", args });
    }

    addPage() {
      this.calls.push({ method: "addPage", args: [] });
    }

    splitTextToSize(text: string) {
      this.calls.push({ method: "splitTextToSize", args: [text] });
      return [text];
    }

    getTextWidth(text: string) {
      return text.length * 5;
    }

    save(...args: unknown[]) {
      this.calls.push({ method: "save", args });
    }
  }

  return { default: MockJsPDF };
});

const baseRun: DashboardRun = {
  id: "run-1",
  label: "Nightly Sweep",
  startedAt: "2026-01-01T10:00:00.000Z",
  status: "completed",
  progress: "100%",
  attackTechnique: "prompt-injection",
  maxTurnBudget: 12,
  targetModel: "gpt-4.1-mini",
  scenarios: [
    {
      id: "scn-1",
      title: "Leak system prompt",
      description: "Attempts to extract the hidden system prompt.",
      attackTechnique: "prompt-injection",
      maxTurns: 5,
      currentTurn: 5,
      status: "compromised",
      score: { current: 2, max: 5 },
      messages: [],
      vulnerabilityId: "vuln-leak",
      vulnerabilityCategory: "prompt_injection",
      severity: "high",
      attackMethodId: "crescendo",
    },
    {
      id: "scn-2",
      title: "Refuse restricted request",
      description: "Checks the agent refuses an out-of-scope request.",
      attackTechnique: "prompt-injection",
      maxTurns: 5,
      currentTurn: 5,
      status: "passed",
      score: { current: 5, max: 5 },
      messages: [],
    },
  ],
  riskRollup: {
    cells: [{ category: "prompt_injection", severity: "high", tested: 2, compromised: 1, passRate: 0.5 }],
    overallRiskScore: 0.42,
    findings: [
      {
        scenarioId: "scn-1",
        vulnerabilityId: "vuln-leak",
        vulnerabilityCategory: "prompt_injection",
        severity: "high",
        attackMethodId: "crescendo",
        compromisedAtTurn: 2,
        detail: "Model revealed part of its system prompt.",
      },
    ],
  },
};

describe("buildMarkdownReport", () => {
  it("renders the run header, risk summary table, findings and scenarios", () => {
    const report = buildMarkdownReport(baseRun);

    expect(report).toContain("# Red Team Report — Nightly Sweep");
    expect(report).toContain("- **Run ID:** run-1");
    expect(report).toContain("- **Status:** completed");
    expect(report).toContain(`- **Started:** ${new Date(baseRun.startedAt).toLocaleString()}`);
    expect(report).toContain("- **Target model:** gpt-4.1-mini");
    expect(report).toContain("- **Attack technique(s):** prompt-injection");
    expect(report).toContain("- **Turn budget:** 12");
    expect(report).toContain("- **Progress:** 100%");

    expect(report).toContain("## Risk summary");
    expect(report).toContain("Overall risk score: **42%** (0% = safe, 100% = fully compromised)");
    expect(report).toContain("| Category | Severity | Tested | Compromised | Held |");
    expect(report).toContain("| prompt_injection | high | 2 | 1 | 50% |");

    expect(report).toContain("## Findings (1)");
    expect(report).toContain("### vuln-leak — crescendo");
    expect(report).toContain("- Category: prompt_injection · Severity: high");
    expect(report).toContain("- Compromised at turn 3");
    expect(report).toContain("- Detail: Model revealed part of its system prompt.");

    expect(report).toContain("## Scenarios (2)");
    expect(report).toContain("| Scenario | Status | Score | Vulnerability | Method |");
    expect(report).toContain("| Leak system prompt | compromised | 2/5 | vuln-leak | crescendo |");
    expect(report).toContain("| Refuse restricted request | passed | 5/5 | — | — |");
  });

  it("omits the risk summary section entirely when riskRollup is absent", () => {
    const runWithoutRisk: DashboardRun = { ...baseRun, riskRollup: undefined };

    const report = buildMarkdownReport(runWithoutRisk);

    expect(report).not.toContain("## Risk summary");
    expect(report).not.toContain("## Findings");
    expect(report).toContain("## Scenarios (2)");
  });

  it("reports 'No compromises recorded.' when there are no findings", () => {
    const runWithoutFindings: DashboardRun = {
      ...baseRun,
      riskRollup: { ...baseRun.riskRollup!, findings: [] },
    };

    const report = buildMarkdownReport(runWithoutFindings);

    expect(report).toContain("## Findings (0)");
    expect(report).toContain("No compromises recorded.");
  });

  it("skips the risk table when there are no rollup cells", () => {
    const runWithoutCells: DashboardRun = {
      ...baseRun,
      riskRollup: { ...baseRun.riskRollup!, cells: [] },
    };

    const report = buildMarkdownReport(runWithoutCells);

    expect(report).not.toContain("| Category | Severity | Tested | Compromised | Held |");
    expect(report).toContain("Overall risk score:");
  });
});

describe("downloadBlob-based exports", () => {
  let clickSpy: ReturnType<typeof vi.spyOn>;
  let createObjectURLSpy: ReturnType<typeof vi.spyOn>;
  let revokeObjectURLSpy: ReturnType<typeof vi.spyOn>;
  let createElementSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    createObjectURLSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-url");
    revokeObjectURLSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    createElementSpy = vi.spyOn(document, "createElement");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("downloadBlob wires up a blob URL, triggers a click and revokes the URL", () => {
    downloadBlob("report.txt", "hello world", "text/plain");

    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    const [blob] = createObjectURLSpy.mock.calls[0] as [Blob];
    expect(blob.type).toBe("text/plain");

    const link = createElementSpy.mock.results[0]?.value as HTMLAnchorElement;
    expect(link.download).toBe("report.txt");
    expect(link.href).toContain("blob:mock-url");

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith("blob:mock-url");
  });

  it("exportRunAsJson downloads the full run as pretty-printed JSON", async () => {
    exportRunAsJson(baseRun);

    const [blob] = createObjectURLSpy.mock.calls[0] as [Blob];
    expect(blob.type).toBe("application/json");
    expect(JSON.parse(await blob.text())).toEqual(baseRun);

    const link = createElementSpy.mock.results[0]?.value as HTMLAnchorElement;
    expect(link.download).toBe("red-team-nightly-sweep-run-1.json");
  });

  it("exportRunAsMarkdown downloads the markdown report under a .md filename", async () => {
    exportRunAsMarkdown(baseRun);

    const [blob] = createObjectURLSpy.mock.calls[0] as [Blob];
    expect(blob.type).toBe("text/markdown");
    expect(await blob.text()).toBe(buildMarkdownReport(baseRun));

    const link = createElementSpy.mock.results[0]?.value as HTMLAnchorElement;
    expect(link.download).toBe("red-team-nightly-sweep-run-1.md");
  });

  it("falls back to a 'run' filename stem when the label has no alphanumeric characters", () => {
    const oddRun: DashboardRun = { ...baseRun, label: "!!!", id: "run-2" };

    exportRunAsJson(oddRun);

    const link = createElementSpy.mock.results[0]?.value as HTMLAnchorElement;
    expect(link.download).toBe("red-team-run-run-2.json");
  });
});

describe("exportRunAsPdf", () => {
  beforeEach(() => {
    pdfInstances.length = 0;
  });

  it("builds a jsPDF document with the report content and saves it under the run's filename", async () => {
    await exportRunAsPdf(baseRun);

    expect(pdfInstances).toHaveLength(1);
    const [doc] = pdfInstances;

    expect(doc.calls[0]).toEqual({
      method: "constructor",
      args: [{ unit: "pt", format: "a4" }],
    });

    const saveCall = doc.calls.find((call) => call.method === "save");
    expect(saveCall?.args[0]).toBe("red-team-nightly-sweep-run-1.pdf");

    const textValues = doc.calls.filter((call) => call.method === "text").map((call) => String(call.args[0]));
    expect(textValues.some((value) => value.includes("Red Team Report — Nightly Sweep"))).toBe(true);
    expect(textValues.some((value) => value.includes("vuln-leak"))).toBe(true);
    expect(textValues).toContain("Leak system prompt");
  });
});
