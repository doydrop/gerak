// GERAK Live chart points — windowed changes to a price line (no dependencies).
// Shared by apps/web/live.html (ES module) and the node tests.
// The pack's changesPct is NOT a price series: each value is the % change
// over one window ending now (h24 = now vs 24h ago). Plotting those raw
// values slopes down whenever the longer window moved more — even when the
// trigger is +58.9%. Reconstructing the implied price levels (100 = now)
// gives a line whose shape matches the sign of the move: a positive
// trigger rises, a negative trigger falls. Points are oldest to newest
// (24h -> 6h -> 1h -> 5m, whatever the pack has), plus a final "now".

/** Window keys, oldest to newest. */
export const WINDOW_ORDER = ["h24", "h6", "h1", "m5"];

/** X-axis label for a window key. */
export function windowLabel(key) {
  if (key === "h24") return "24h";
  if (key === "h6") return "6h";
  if (key === "h1") return "1h";
  if (key === "m5") return "5m";
  return key;
}

/**
 * Implied price level `key` ago, with now = 100. change c means the price
 * moved c% over that window, so the price then was 100 / (1 + c/100).
 * A change of -100% (price went to zero) is clamped to a level of 0.
 */
export function priceLevelAt(changePct) {
  if (changePct === null || changePct === undefined) return null;
  const c = Number(changePct);
  if (!Number.isFinite(c)) return null;
  if (c <= -100) return 0;
  return 100 / (1 + c / 100);
}

/**
 * Chart points for a pack's changesPct: [{ label, value }] oldest to
 * newest, one per window present in the pack, plus a final { label: "now",
 * value: 100 }. Returns [] when the pack has no usable window change
 * (fewer than 2 points cannot draw a line).
 */
export function windowPricePoints(changesPct) {
  const pts = [];
  for (const k of WINDOW_ORDER) {
    const v = changesPct?.[k];
    if (v === undefined || v === null) continue;
    const level = priceLevelAt(v);
    if (level === null) continue;
    pts.push({ label: windowLabel(k), value: level });
  }
  if (pts.length < 1) return [];
  pts.push({ label: "now", value: 100 });
  return pts;
}
