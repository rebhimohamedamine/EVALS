export function formatMs(ms: number) {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

export function formatPct(value: number) {
  if (value > 0 && value < 0.01) return "<1%";
  return `${Math.round(value * 100)}%`;
}

export function formatPct1(value: number) {
  if (value > 0 && value < 0.001) return "<0.1%";
  return `${(value * 100).toFixed(1)}%`;
}

export function formatAvgSteps(value: number) {
  if (value === 0) return "0";
  return value.toFixed(1);
}

export function formatCount(value: number) {
  return value.toLocaleString();
}
