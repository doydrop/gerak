// GERAK bubble map — layout + style helpers (no dependencies).
// Shared by apps/web/map.html (ES module) and the node tests.
// The v7 mockup (mockup-v7-bubble.html) is the visual reference: pad rects,
// the diameter scale, the fill-alpha scale and the logo ratios below are all
// measured from it. Positions are NOT copied from the mockup — packCircles
// computes them from the data, so live runs lay out the same way.

export const TINY_MAX_D = 60; // bubbles smaller than this: logo only, symbol + % as a caption below
export const CAPTION_PX = 24; // vertical space a tiny bubble's caption needs below it
export const DIAMETER_K = 0.179; // bubble diameter px = K * sqrt(24h volume USD)

/** Pad rects in stage coordinates, from the v7 mockup. */
export const PAD_RECTS = {
  "Solana Meme": { x: 48, y: 12, w: 470, h: 540 },
  AI: { x: 536, y: 12, w: 250, h: 308 },
  DeFi: { x: 804, y: 12, w: 290, h: 430 },
  RWA: { x: 536, y: 328, w: 250, h: 224 },
  "Onchain, unlisted": { x: 804, y: 454, w: 290, h: 186 },
};

/** Stage size that fits all five pads (mockup: right edge 1094, bottom 640). */
export const STAGE_W = 1106;
export const STAGE_H = 652;

/** Rect for a group pad. Unknown groups (live runs) stack below the five
 * known pads instead of overlapping them; the stage grows to fit. */
export function padRect(name, extraIndex) {
  const known = PAD_RECTS[name];
  if (known) return known;
  const i = extraIndex ?? 0;
  return { x: 48 + (i % 4) * 268, y: 664 + Math.floor(i / 4) * 212, w: 250, h: 200 };
}

/** Bubble diameter in px for a 24h volume (area ∝ volume). */
export function diameterFor(volumeUsdH24) {
  return Math.max(28, DIAMETER_K * Math.sqrt(Math.max(0, volumeUsdH24)));
}

/** Fill alpha from |% change| — mockup: 0.6% -> 0.16, 16.2% -> 0.37, 22% -> 0.43. */
export function fillAlpha(changePct) {
  return Math.min(0.45, Math.max(0.15, 0.15 + 0.013 * Math.abs(changePct)));
}

/** Fill + border colors for a bubble. Green up, red down (v6 --up/--down). */
export function bubbleColors(changePct) {
  const rgb = changePct >= 0 ? "94,230,168" : "255,92,122";
  const fill = fillAlpha(changePct);
  const border = Math.min(0.7, Math.max(0.3, fill * 1.55));
  return { fill: `rgba(${rgb},${fill.toFixed(2)})`, border: `rgba(${rgb},${border.toFixed(2)})`, up: changePct >= 0 };
}

/** Logo diameter inside a bubble of diameter d (mockup ratios). */
export function logoSizeFor(d) {
  return d < TINY_MAX_D ? Math.round(d * 0.6) : Math.round(0.31 * d + 6);
}

/** Symbol / % font sizes inside a bubble of diameter d (mockup ratios). */
export function metaFontFor(d) {
  return {
    symbol: Math.min(18, Math.max(9, Math.round(d * 0.09))),
    pct: Math.min(20, Math.max(11, Math.round(d * 0.1))),
  };
}

/** Chip class for a cause label (same mapping as live.html). */
export function chipClassFor(label) {
  if (label === "New pool") return "new";
  if (label === "Sector rotation") return "cat";
  if (label === "Whale-thin liquidity") return "flag";
  return "low";
}

function trim2(n) {
  const s = n.toFixed(2);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

/** USD, same rules as the core fmtUsd: $3.95k / $2.1M. */
export function fmtUsd(n) {
  if (n >= 1e6) return `$${trim2(n / 1e6)}M`;
  if (n >= 1e3) return `$${trim2(n / 1e3)}k`;
  if (n >= 1) return `$${trim2(n)}`;
  return `$${n.toFixed(2)}`;
}

/** Price, 4 significant digits (same rule as the core fmtPrice). */
export function fmtPrice(n) {
  if (n === 0) return "$0";
  return `$${String(Number(n.toPrecision(4)))}`;
}

// ------------------------------------------------------- circle packing

function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

/**
 * Pack circles inside a rect. items: [{ r, extraBottom? }] — extraBottom is
 * the space a tiny bubble's caption needs below it. Returns the placed
 * circles as [{ x, y, r }] (centers, same order as the input) or null when
 * they cannot fit at this scale. Deterministic: same input, same output.
 * Largest first at the pad center, then each next circle at the closest valid
 * spot tangent to two placed circles (or one circle + a wall), with a coarse
 * grid scan as fallback.
 */
export function packCircles(items, rect) {
  const order = items.map((it, i) => ({ ...it, i })).sort((a, b) => b.r - a.r || a.i - b.i);
  const placed = new Map(); // index -> { x, y, r }
  const cx0 = rect.x + rect.w / 2;
  const cy0 = rect.y + rect.h / 2;

  function fits(x, y, r, extraBottom, ignore) {
    if (x - r < rect.x || x + r > rect.x + rect.w) return false;
    if (y - r < rect.y || y + r + (extraBottom ?? 0) > rect.y + rect.h) return false;
    for (const [j, c] of placed) {
      if (j === ignore) continue;
      if (dist(x, y, c.x, c.y) < r + c.r - 1e-9) return false;
    }
    return true;
  }

  function tangentPoints(a, b, r) {
    // Points at distance a.r + r from a and b.r + r from b.
    const d = dist(a.x, a.y, b.x, b.y);
    const r1 = a.r + r;
    const r2 = b.r + r;
    if (d > r1 + r2 || d < Math.abs(r1 - r2) || d === 0) return [];
    const ex = (b.x - a.x) / d;
    const ey = (b.y - a.y) / d;
    const aLen = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, r1 * r1 - aLen * aLen));
    const px = a.x + ex * aLen;
    const py = a.y + ey * aLen;
    return [
      { x: px - ey * h, y: py + ex * h },
      { x: px + ey * h, y: py - ex * h },
    ];
  }

  for (const item of order) {
    const r = item.r;
    const extraBottom = item.extraBottom ?? 0;
    if (placed.size === 0) {
      if (r * 2 > rect.w || r * 2 + extraBottom > rect.h) return null;
      placed.set(item.i, { x: cx0, y: cy0, r });
      continue;
    }
    const placedList = [...placed.values()];
    const candidates = [];
    for (let i = 0; i < placedList.length; i++) {
      for (let j = i + 1; j < placedList.length; j++) {
        candidates.push(...tangentPoints(placedList[i], placedList[j], r));
      }
      // Tangent to one placed circle + one wall.
      const c = placedList[i];
      const walls = [
        { x: rect.x + r, y: c.y },
        { x: rect.x + rect.w - r, y: c.y },
        { x: c.x, y: rect.y + r },
        { x: c.x, y: rect.y + rect.h - r - extraBottom },
      ];
      for (const w of walls) {
        const dx = w.x - c.x;
        const need = c.r + r;
        if (Math.abs(dx) > need) continue;
        const dy = Math.sqrt(Math.max(0, need * need - dx * dx));
        candidates.push({ x: w.x, y: c.y + dy });
        candidates.push({ x: w.x, y: c.y - dy });
      }
    }
    // Coarse grid scan as fallback (step ~ r/2, deterministic order).
    const step = Math.max(4, r / 2);
    for (let gy = rect.y + r; gy <= rect.y + rect.h - r - extraBottom + 1e-9; gy += step) {
      for (let gx = rect.x + r; gx <= rect.x + rect.w - r + 1e-9; gx += step) {
        candidates.push({ x: gx, y: gy });
      }
    }
    let best = null;
    let bestScore = Infinity;
    for (const cand of candidates) {
      if (!fits(cand.x, cand.y, r, extraBottom)) continue;
      const score = dist(cand.x, cand.y, cx0, cy0);
      if (score < bestScore - 1e-9) {
        bestScore = score;
        best = cand;
      }
    }
    if (!best) return null;
    placed.set(item.i, { x: best.x, y: best.y, r });
  }
  return items.map((_, i) => placed.get(i));
}

/**
 * Lay out one group's bubbles inside its pad. tiles: [{ volumeUsdH24, ... }]
 * (any order — the packer sorts by size). Returns [{ x, y, d, tiny }] in the
 * input order, or null when even a 40% scale does not fit.
 */
export function packBubbles(tiles, pad) {
  const rect = { x: pad.x + 8, y: pad.y + 28, w: pad.w - 16, h: pad.h - 36 };
  for (let scale = 1; scale >= 0.4; scale -= 0.1) {
    const items = tiles.map((t) => {
      const d = diameterFor(t.volumeUsdH24) * scale;
      return { r: d / 2, extraBottom: d < TINY_MAX_D ? CAPTION_PX : 0, d };
    });
    const placed = packCircles(items, rect);
    if (placed) {
      return placed.map((p, i) => ({ x: p.x, y: p.y, d: items[i].d, tiny: items[i].d < TINY_MAX_D }));
    }
  }
  return null;
}
