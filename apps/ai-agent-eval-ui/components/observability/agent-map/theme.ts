import type { CSSProperties } from "react";

export type AgentMapTheme = "light" | "dark";

export type AgentMapTokens = {
  bg: string;
  card: string;
  sel: string;
  line: string;
  line2: string;
  text: string;
  muted: string;
  track: string;
  redsoft: string;
};

const LIGHT_TOKENS: AgentMapTokens = {
  bg: "#f7f7f5",
  card: "#ffffff",
  sel: "#eaf5ef",
  line: "#e5e5e1",
  line2: "#d3d4d0",
  text: "#16181d",
  muted: "#5b626e",
  track: "#ebebe7",
  redsoft: "#fbeaea",
};

const DARK_TOKENS: AgentMapTokens = {
  bg: "#0f1115",
  card: "#161a20",
  sel: "#16271f",
  line: "#262b33",
  line2: "#363c46",
  text: "#eceef1",
  muted: "#a0a7b2",
  track: "#222831",
  redsoft: "#2a1a1c",
};

export const AGENT_MAP_ACCENT = "#2a9d78";
export const AGENT_MAP_RED = "#dc4545";

export function getAgentMapTokens(theme: AgentMapTheme): AgentMapTokens {
  return theme === "dark" ? DARK_TOKENS : LIGHT_TOKENS;
}

/**
 * CSS custom properties scoped to the Agent map root, keyed to match the
 * design spec (--bg, --card, --sel, ...). Every agent-map-local component
 * reads these vars instead of hard-coding a color, so both themes stay in
 * sync from this one place.
 */
export function getAgentMapCssVars(theme: AgentMapTheme): CSSProperties {
  const tokens = getAgentMapTokens(theme);
  return {
    "--bg": tokens.bg,
    "--card": tokens.card,
    "--sel": tokens.sel,
    "--line": tokens.line,
    "--line2": tokens.line2,
    "--text": tokens.text,
    "--muted": tokens.muted,
    "--track": tokens.track,
    "--redsoft": tokens.redsoft,
    "--accent": AGENT_MAP_ACCENT,
    "--red": AGENT_MAP_RED,
  } as CSSProperties;
}
