import { describe, expect, it } from "vitest";
import {
  annotationsById,
  datasets,
  docs,
  getAnnotations,
  getExperimentRuns,
  getObservabilityStreamById,
  getObservabilityStreams,
  getObservabilityTraceById,
  getObservabilityTraces,
  getOverviewExperiments,
  getOverviewPlaygrounds,
  getOverviewResources,
  getPlaygroundCases,
  getProjectById,
  getProjectLogs,
  getProjectOverview,
  helpTopics,
  metrics,
  observabilityStreamsById,
  observabilityTracesByProjectAndStream,
  overviewExperimentsById,
  overviewPlaygroundsById,
  overviewResourcesById,
  playgroundCasesById,
  projectLogsById,
  projectOverviewById,
  experimentRunsById,
} from "@/lib/mock-dashboard-data";
import { projects } from "@/lib/mock-projects";

describe("mock-dashboard-data static fixtures", () => {
  it("keys the per-project records with ids that exist in the projects list", () => {
    const knownProjectIds = new Set(projects.map((project) => project.id));
    for (const id of Object.keys(projectOverviewById)) {
      expect(knownProjectIds.has(id)).toBe(true);
    }
  });

  it("exposes non-empty global fixture arrays with required fields", () => {
    expect(datasets.length).toBeGreaterThan(0);
    for (const dataset of datasets) {
      expect(typeof dataset.id).toBe("string");
      expect(typeof dataset.name).toBe("string");
      expect(dataset.rows).toBeGreaterThanOrEqual(0);
    }

    expect(metrics.length).toBeGreaterThan(0);
    expect(docs.length).toBeGreaterThan(0);
    expect(helpTopics.length).toBeGreaterThan(0);
  });
});

describe("getProjectById", () => {
  it("returns the matching project", () => {
    expect(getProjectById("qwerty-core")?.name).toBe("qwerty-core");
  });

  it("returns undefined for an unknown id", () => {
    expect(getProjectById("does-not-exist")).toBeUndefined();
  });
});

describe("pickProjectData fallback behavior", () => {
  it("returns the exact per-project record when the id is known", () => {
    expect(getProjectOverview("qwerty-core")).toBe(projectOverviewById["qwerty-core"]);
    expect(getProjectLogs("my-first-project")).toBe(projectLogsById["my-first-project"]);
  });

  it("falls back to the my-first-project record for an unknown project id", () => {
    expect(getProjectOverview("totally-unknown-project")).toBe(projectOverviewById["my-first-project"]);
    expect(getProjectLogs("totally-unknown-project")).toBe(projectLogsById["my-first-project"]);
    expect(getObservabilityStreams("totally-unknown-project")).toBe(observabilityStreamsById["my-first-project"]);
    expect(getOverviewPlaygrounds("totally-unknown-project")).toBe(overviewPlaygroundsById["my-first-project"]);
    expect(getOverviewExperiments("totally-unknown-project")).toBe(overviewExperimentsById["my-first-project"]);
    expect(getOverviewResources("totally-unknown-project")).toBe(overviewResourcesById["my-first-project"]);
    expect(getPlaygroundCases("totally-unknown-project")).toBe(playgroundCasesById["my-first-project"]);
    expect(getExperimentRuns("totally-unknown-project")).toBe(experimentRunsById["my-first-project"]);
    expect(getAnnotations("totally-unknown-project")).toBe(annotationsById["my-first-project"]);
  });
});

describe("getObservabilityStreamById", () => {
  it("finds a stream by id within a known project", () => {
    const stream = getObservabilityStreamById("my-first-project", "support-triage");
    expect(stream?.name).toBe("Support Triage");
  });

  it("falls back to the first stream when the stream id is unknown", () => {
    const stream = getObservabilityStreamById("my-first-project", "does-not-exist");
    expect(stream).toBe(observabilityStreamsById["my-first-project"][0]);
  });
});

describe("getObservabilityTraces", () => {
  it("returns the traces for a known project and stream", () => {
    const traces = getObservabilityTraces("my-first-project", "support-triage");
    expect(traces).toBe(observabilityTracesByProjectAndStream["my-first-project"]["support-triage"]);
    expect(traces.length).toBeGreaterThan(0);
  });

  it("falls back to the first stream's traces when the stream id is unknown", () => {
    const traces = getObservabilityTraces("my-first-project", "does-not-exist");
    expect(traces).toBe(observabilityTracesByProjectAndStream["my-first-project"]["qa-chats"]);
  });

  it("falls back to the default project's traces when the project id is unknown", () => {
    const traces = getObservabilityTraces("totally-unknown-project", "qa-chats");
    expect(traces).toBe(observabilityTracesByProjectAndStream["my-first-project"]["qa-chats"]);
  });
});

describe("getObservabilityTraceById", () => {
  it("finds a trace by id across every stream in the project", () => {
    const trace = getObservabilityTraceById("my-first-project", "trace-st-5102");
    expect(trace?.streamId).toBe("support-triage");
  });

  it("returns null when the trace id does not exist", () => {
    expect(getObservabilityTraceById("my-first-project", "does-not-exist")).toBeNull();
  });
});
