import type { CSSProperties } from "react";

export type DrawerTheme = "light" | "dark";

export type DrawerTokens = {
  bg: string;
  card: string;
  sel: string;
  line: string;
  line2: string;
  text: string;
  muted: string;
  mono: string;
  track: string;
  okline: string;
};

const LIGHT_TOKENS: DrawerTokens = {
  bg: "#f7f7f5",
  card: "#ffffff",
  sel: "#eaf5ef",
  line: "#e5e5e1",
  line2: "#d3d4d0",
  text: "#16181d",
  muted: "#5b626e",
  mono: "#f0f0ec",
  track: "#ebebe7",
  okline: "#cfe6da",
};

const DARK_TOKENS: DrawerTokens = {
  bg: "#0f1115",
  card: "#161a20",
  sel: "#16271f",
  line: "#262b33",
  line2: "#363c46",
  text: "#eceef1",
  muted: "#a0a7b2",
  mono: "#1d222a",
  track: "#222831",
  okline: "#254236",
};

export const DRAWER_ACCENT = "#2a9d78";

export function getDrawerTokens(theme: DrawerTheme): DrawerTokens {
  return theme === "dark" ? DARK_TOKENS : LIGHT_TOKENS;
}

/**
 * CSS custom properties scoped to the drawer root, keyed to match the
 * design spec (--bg, --card, --sel, ...). Every drawer-local component
 * reads these vars instead of hard-coding a color, so both themes stay in
 * sync from this one place.
 */
export function getDrawerCssVars(theme: DrawerTheme): CSSProperties {
  const tokens = getDrawerTokens(theme);
  return {
    "--bg": tokens.bg,
    "--card": tokens.card,
    "--sel": tokens.sel,
    "--line": tokens.line,
    "--line2": tokens.line2,
    "--text": tokens.text,
    "--muted": tokens.muted,
    "--mono": tokens.mono,
    "--track": tokens.track,
    "--okline": tokens.okline,
    "--accent": DRAWER_ACCENT,
  } as CSSProperties;
}
