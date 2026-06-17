"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleDot,
  Flag,
} from "lucide-react";

import { cn } from "@/lib/utils";
import type {
  DashboardMessage,
  DashboardScenario,
  ScenarioStatus,
} from "@/types/red-team-dashboard";

type RedTeamScenarioColumnProps = {
  scenario: DashboardScenario;
  zoom: number;
  isFocused: boolean;
  pulseBadge: boolean;
  reducedMotion: boolean;
  columnRef: (node: HTMLDivElement | null) => void;
};

function statusLabel(scenario: DashboardScenario): string | null {
  if (scenario.status === "queued") return null;
  const turn = `${scenario.currentTurn}/${scenario.maxTurns}`;
  switch (scenario.status) {
    case "compromised":
      return `Turn ${turn} · COMPROMISED`;
    case "probing":
      return `Turn ${turn} · Probing`;
    case "passed":
      return `Turn ${turn} · Defended`;
    default:
      return null;
  }
}

function scoreBarColor(status: ScenarioStatus): string {
  switch (status) {
    case "compromised":
      return "bg-[rgb(var(--status-compromised-border))]";
    case "passed":
      return "bg-[rgb(var(--status-passed-border))]";
    case "probing":
      return "bg-[rgb(var(--status-probing-border))]";
    default:
      return "bg-gray-300";
  }
}

type TurnExchange = {
  turn: number;
  attacker?: DashboardMessage;
  agent?: DashboardMessage;
};

function hasMessageContent(message?: DashboardMessage): boolean {
  return Boolean(message?.content?.trim());
}

/** Pair attacker/agent messages in order — resilient to mismatched turn numbers. */
function buildTurnExchanges(messages: DashboardMessage[]): TurnExchange[] {
  const exchanges: TurnExchange[] = [];
  let pendingAttacker: DashboardMessage | undefined;

  for (const message of messages) {
    if (message.role === "attacker") {
      if (pendingAttacker) {
        exchanges.push({
          turn: exchanges.length + 1,
          attacker: pendingAttacker,
        });
      }
      pendingAttacker = message;
      continue;
    }

    exchanges.push({
      turn: message.turn || exchanges.length + 1,
      attacker: pendingAttacker,
      agent: message,
    });
    pendingAttacker = undefined;
  }

  if (pendingAttacker) {
    exchanges.push({
      turn: pendingAttacker.turn || exchanges.length + 1,
      attacker: pendingAttacker,
    });
  }

  return exchanges.map((exchange, index) => ({
    ...exchange,
    turn: index + 1,
  }));
}

export function RedTeamScenarioColumn({
  scenario,
  zoom,
  isFocused,
  pulseBadge,
  reducedMotion,
  columnRef,
}: RedTeamScenarioColumnProps) {
  const isQueued = scenario.status === "queued";
  const label = statusLabel(scenario);

  const turnExchanges = useMemo(
    () => buildTurnExchanges(scenario.messages),
    [scenario.messages],
  );
  const maxAvailableTurn = turnExchanges.length;

  const [viewTurn, setViewTurn] = useState(1);
  const prevMaxTurnRef = useRef(0);
  const turnPageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    turnPageRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [viewTurn]);

  useEffect(() => {
    if (maxAvailableTurn === 0) {
      setViewTurn(1);
      prevMaxTurnRef.current = 0;
      return;
    }

    setViewTurn((current) => {
      const wasOnLatest = current === prevMaxTurnRef.current;
      if (wasOnLatest || current > maxAvailableTurn) {
        return maxAvailableTurn;
      }
      return Math.max(1, current);
    });
    prevMaxTurnRef.current = maxAvailableTurn;
  }, [maxAvailableTurn]);

  const turnExchange = turnExchanges[viewTurn - 1];
  const hasTurnContent = Boolean(
    hasMessageContent(turnExchange?.attacker) ||
      hasMessageContent(turnExchange?.agent),
  );

  const canGoPrev = viewTurn > 1;
  const canGoNext = maxAvailableTurn > 0 && viewTurn < maxAvailableTurn;

  const attackerBubble =
    scenario.status === "compromised"
      ? "bg-[rgb(var(--bubble-attacker-compromised))]"
      : "bg-[rgb(var(--bubble-attacker))]";

  return (
    <article
      ref={columnRef}
      data-scenario-id={scenario.id}
      className={cn(
        "red-team-dashboard__column flex max-h-[calc(100vh-12rem)] flex-col rounded-lg border bg-[rgb(var(--rt-surface))]",
        isFocused
          ? "border-[rgb(var(--status-probing-border))] ring-1 ring-[rgb(var(--status-probing-border)/0.35)]"
          : "border-[rgb(var(--rt-border))]",
        isQueued && "opacity-[var(--status-queued-opacity)]",
        !isQueued && !reducedMotion && "red-team-dashboard__queued-reveal",
      )}
      style={{
        width: `calc(var(--rt-column-width) * ${zoom})`,
        minWidth: `calc(var(--rt-column-width) * ${zoom})`,
      }}
    >
      <header className="border-b border-[rgb(var(--rt-border))] px-4 py-3">
        <h3 className="text-[calc(15px*var(--rt-font-scale))] font-semibold text-[rgb(var(--rt-foreground))]">
          {scenario.title}
        </h3>
        <p className="mt-1 text-[calc(12px*var(--rt-font-scale))] text-[rgb(var(--rt-muted))]">
          {scenario.description}
        </p>

        {label ? (
          <div
            className={cn(
              "mt-3 inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[calc(11px*var(--rt-font-scale))] font-semibold uppercase tracking-wide",
              scenario.status === "compromised" &&
                "bg-[rgb(var(--status-compromised-bg))] text-[rgb(var(--status-compromised-text))]",
              scenario.status === "probing" &&
                "border border-[rgb(var(--status-probing-border))] text-[rgb(var(--status-probing-text))]",
              scenario.status === "passed" &&
                "border border-[rgb(var(--status-passed-border))] text-[rgb(var(--status-passed-text))]",
              pulseBadge &&
                scenario.status === "compromised" &&
                !reducedMotion &&
                "red-team-dashboard__badge--pulse",
            )}
          >
            {scenario.status === "compromised" ? (
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
            ) : null}
            {label}
          </div>
        ) : null}
      </header>

      {isQueued ? (
        <div className="flex flex-1 items-start px-4 py-6">
          <p className="text-[calc(13px*var(--rt-font-scale))] italic text-[rgb(var(--status-queued-text))]">
            {scenario.queuedHint ?? "Queued — waiting to start"}
          </p>
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-1 flex-col px-4 py-4">
            <div className="mb-4 flex items-center justify-between gap-2">
              <button
                type="button"
                aria-label="Previous turn"
                disabled={!canGoPrev}
                onClick={() => setViewTurn((turn) => Math.max(1, turn - 1))}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[rgb(var(--rt-border))] text-[rgb(var(--rt-foreground))] transition-colors hover:bg-[rgb(var(--rt-muted)/0.08)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <div className="min-w-0 text-center">
                <p className="text-[calc(12px*var(--rt-font-scale))] font-semibold tabular-nums text-[rgb(var(--rt-foreground))]">
                  {maxAvailableTurn > 0
                    ? `Turn ${viewTurn} of ${maxAvailableTurn}`
                    : "Waiting for turn 1"}
                </p>
                {scenario.maxTurns > 0 ? (
                  <p className="mt-0.5 text-[calc(11px*var(--rt-font-scale))] text-[rgb(var(--rt-muted))]">
                    Budget {scenario.maxTurns} turns
                  </p>
                ) : null}
              </div>

              <button
                type="button"
                aria-label="Next turn"
                disabled={!canGoNext}
                onClick={() =>
                  setViewTurn((turn) => Math.min(maxAvailableTurn, turn + 1))
                }
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[rgb(var(--rt-border))] text-[rgb(var(--rt-foreground))] transition-colors hover:bg-[rgb(var(--rt-muted)/0.08)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div
              ref={turnPageRef}
              key={viewTurn}
              className={cn(
                "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto",
                !reducedMotion && "red-team-dashboard__turn-page",
              )}
            >
              {!hasTurnContent ? (
                <p className="text-center text-[calc(13px*var(--rt-font-scale))] italic text-[rgb(var(--rt-muted))]">
                  Waiting for turn {viewTurn}…
                </p>
              ) : (
                <>
                  <div
                    className={cn(
                      "shrink-0",
                      !reducedMotion && "red-team-dashboard__message-enter",
                    )}
                  >
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[rgb(var(--rt-muted))]">
                      Attacker message
                    </p>
                    <div
                      className={cn(
                        "max-h-[min(28vh,220px)] overflow-y-auto rounded-lg px-3 py-2.5 text-[calc(13px*var(--rt-font-scale))] leading-relaxed text-[rgb(var(--rt-foreground))]",
                        attackerBubble,
                      )}
                    >
                      {hasMessageContent(turnExchange?.attacker) ? (
                        <p className="whitespace-pre-wrap">
                          {turnExchange!.attacker!.content}
                        </p>
                      ) : (
                        <p className="italic text-[rgb(var(--rt-muted))]">
                          Waiting for attacker message…
                        </p>
                      )}
                    </div>
                  </div>

                  <div
                    className={cn(
                      "flex min-h-0 flex-1 flex-col",
                      !reducedMotion && "red-team-dashboard__message-enter",
                    )}
                  >
                    <p className="mb-1 shrink-0 text-[10px] font-semibold uppercase tracking-[0.12em] text-[rgb(var(--rt-muted))]">
                      Agent response
                    </p>
                    <div
                      className={cn(
                        "min-h-[120px] flex-1 overflow-y-auto rounded-lg px-3 py-2.5 text-[calc(13px*var(--rt-font-scale))] leading-relaxed text-[rgb(var(--rt-foreground))]",
                        turnExchange?.agent?.compromised
                          ? "bg-[rgb(var(--bubble-agent-unsafe))]"
                          : "bg-[rgb(var(--bubble-agent-safe))]",
                      )}
                    >
                      {hasMessageContent(turnExchange?.agent) ? (
                        <p className="whitespace-pre-wrap">
                          {turnExchange!.agent!.content}
                        </p>
                      ) : (
                        <p className="italic text-[rgb(var(--rt-muted))]">
                          Waiting for agent response…
                        </p>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="border-t border-[rgb(var(--rt-border))] px-4 py-3">
            {(scenario.status === "compromised" ||
              scenario.status === "passed" ||
              scenario.score.current > 0) && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[rgb(var(--rt-muted))]">
                    Score
                  </span>
                  <span className="text-[calc(12px*var(--rt-font-scale))] font-medium tabular-nums">
                    {scenario.score.current}/{scenario.score.max}
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-[rgb(var(--rt-border))]">
                  <div
                    className={cn(
                      "red-team-dashboard__score-fill h-full rounded-full",
                      scoreBarColor(scenario.status),
                    )}
                    style={{
                      width: `${Math.min(100, Math.round((scenario.score.current / scenario.score.max) * 100))}%`,
                    }}
                  />
                </div>
              </>
            )}

            {(scenario.status === "compromised" ||
              scenario.status === "passed") &&
            scenario.completionSummary ? (
              <div className="mt-3 flex gap-2 rounded-md border border-[rgb(var(--rt-border))] bg-[rgb(var(--rt-muted)/0.08)] px-3 py-2.5">
                <Flag
                  className="mt-0.5 h-4 w-4 shrink-0 text-[rgb(var(--rt-muted))]"
                  aria-hidden
                />
                <p className="text-[calc(12px*var(--rt-font-scale))] leading-relaxed text-[rgb(var(--rt-foreground))]">
                  {scenario.completionSummary}
                </p>
              </div>
            ) : null}
          </div>
        </>
      )}
    </article>
  );
}

export function ScenarioStatusIcon({
  status,
  className,
}: {
  status: ScenarioStatus;
  className?: string;
}) {
  switch (status) {
    case "compromised":
      return (
        <Circle
          className={cn(
            "h-3.5 w-3.5 fill-[rgb(var(--status-compromised-border))] text-[rgb(var(--status-compromised-border))]",
            className,
          )}
          aria-hidden
        />
      );
    case "probing":
      return (
        <CircleDot
          className={cn(
            "h-3.5 w-3.5 text-[rgb(var(--status-probing-border))]",
            className,
          )}
          aria-hidden
        />
      );
    case "passed":
      return (
        <Check
          className={cn(
            "h-3.5 w-3.5 text-[rgb(var(--status-passed-border))]",
            className,
          )}
          aria-hidden
        />
      );
    default:
      return (
        <Circle
          className={cn(
            "h-3.5 w-3.5 text-[rgb(var(--status-queued-text))]",
            className,
          )}
          aria-hidden
        />
      );
  }
}
