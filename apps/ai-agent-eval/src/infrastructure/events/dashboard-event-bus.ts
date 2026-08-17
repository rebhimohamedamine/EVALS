import { EventEmitter } from "node:events";

export type DashboardEvent =
  | {
      type: "trace.completed";
      projectId: string;
      traceId: string;
      status: "completed" | "failed" | "running";
      costUsd?: number | null;
    }
  | {
      type: "eval.run.completed";
      projectId: string;
      runId: string;
      status: string;
    }
  | {
      type: "judge.metric.completed";
      projectId: string;
      runId: string;
      status: string;
    }
    | {
      type: "monitor.eval.completed";
      projectId: string;
      monitorId: string;
      traceId: string;
      score: number;
      passed: boolean;
    }
    | {
      type: "alert.fired";
      projectId: string;
      ruleId: string;
      streamId: string;
    };

type DashboardEventListener = (event: DashboardEvent) => void;

class DashboardEventBus {
  private readonly emitter = new EventEmitter();

  publish(event: DashboardEvent): void {
    this.emitter.emit("dashboard-event", event);
    this.emitter.emit(`project:${event.projectId}`, event);
  }

  subscribe(params: {
    projectId?: string;
    listener: DashboardEventListener;
  }): () => void {
    const channel = params.projectId
      ? `project:${params.projectId}`
      : "dashboard-event";
    this.emitter.on(channel, params.listener);
    return () => {
      this.emitter.off(channel, params.listener);
    };
  }
}

const globalBus = globalThis as typeof globalThis & {
  __qweryDashboardEventBus?: DashboardEventBus;
};

export function getDashboardEventBus(): DashboardEventBus {
  if (!globalBus.__qweryDashboardEventBus) {
    globalBus.__qweryDashboardEventBus = new DashboardEventBus();
  }
  return globalBus.__qweryDashboardEventBus;
}

export function publishDashboardEvent(event: DashboardEvent): void {
  getDashboardEventBus().publish(event);
}

export function subscribeDashboardEvents(params: {
  projectId?: string;
  listener: DashboardEventListener;
}): () => void {
  return getDashboardEventBus().subscribe(params);
}
