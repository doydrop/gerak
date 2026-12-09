// GERAK bubble map — layout + style helpers (no dependencies).
// Shared by apps/web/map.html (ES module) and the node tests.
// The v7 design (mockup-v7-bubble.html) is the visual reference: pad rects,
// the diameter scale, the fill-alpha scale and the logo ratios below are all
// measured from it. Positions are NOT copied from the design — packCircles
// computes them from the data, so live runs lay out the same way.

export const TINY_MAX_D = 60; // bubbles smaller than this: logo only, symbol + % as a caption below
export const CAPTION_PX = 28; // vertical space a tiny bubble's caption needs below it (5px gap + two text lines)
export const DIAMETER_K = 0.179; // bubble diameter px = K * sqrt(24h volume USD)
export const BUBBLE_GAP_PX = 10; // minimum edge-to-edge gap between bubbles
export const TIP_W = 168; // tooltip width (matches the .tip CSS)
export const TIP_H = 96; // tooltip height (approx. — name + price + vol line)
export const ONCHAIN_GROUP = "Onchain, unlisted"; // the pad for tokens with no CoinGecko id
export const MAX_PAD_BUBBLES = 8; // max bubbles a pad shows; the rest are a "+N more" chip (Onchain) or dropped (other pads)

/** Pad rects in stage coordinates, from the v7 design. */
export const PAD_RECTS = {
  "Solana Meme": { x: 48, y: 12, w: 470, h: 540 },
  AI: { x: 536, y: 12, w: 250, h: 308 },
  DeFi: { x: 804, y: 12, w: 290, h: 430 },
  RWA: { x: 536, y: 328, w: 250, h: 224 },
  "Onchain, unlisted": { x: 804, y: 454, w: 290, h: 186 },
};

/** Stage size that fits all five pads (v7 design: right edge 1094, bottom 640). */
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

/** Bubble diameter in px for a 24h volume (area ∝ volume). A missing or
 * invalid volume (a live candidate whose pool has no volume yet) is not
 * NaN — it renders at the minimum diameter instead of blanking the pad. */
export function diameterFor(volumeUsdH24) {
  if (!Number.isFinite(volumeUsdH24) || volumeUsdH24 <= 0) return 28;
  return Math.max(28, DIAMETER_K * Math.sqrt(volumeUsdH24));
}

/**
 * Half the width of a tiny bubble's caption (symbol line at 9px + % line).
 * The caption is wider than the bubble, so the packer must reserve this
 * horizontally — otherwise a long symbol (SINGULARITY) hangs past the pad.
 */
export function captionHalfWidth(symbol) {
  return Math.max(25, String(symbol ?? "").length * 3.5 + 8);
}

/** Fill alpha from |% change| — v7 design: 0.6% -> 0.16, 16.2% -> 0.37, 22% -> 0.43. */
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

/** Logo diameter inside a bubble of diameter d (v7 design ratios). */
export function logoSizeFor(d) {
  return d < TINY_MAX_D ? Math.round(d * 0.6) : Math.round(0.31 * d + 6);
}

/** Symbol / % font sizes inside a bubble of diameter d (v7 design ratios). */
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
  // A tile with no volume must not crash the whole map render — the
  // tooltip calls this on the raw JSON value, and one bad tile used to
  // throw here and blank all eight pads.
  if (!Number.isFinite(n)) return "$0";
  if (n >= 1e6) return `$${trim2(n / 1e6)}M`;
  if (n >= 1e3) return `$${trim2(n / 1e3)}k`;
  if (n >= 1) return `$${trim2(n)}`;
  return `$${n.toFixed(2)}`;
}

/** Price, 4 significant digits (same rule as the core fmtPrice). */
export function fmtPrice(n) {
  if (!Number.isFinite(n)) return "$0";
  if (n === 0) return "$0";
  return `$${String(Number(n.toPrecision(4)))}`;
}

// ------------------------------------------------------- circle packing

function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

/** Edge-to-edge gap between two circles (negative = overlap). */
export function edgeGap(a, b) {
  return dist(a.x, a.y, b.x, b.y) - a.r - b.r;
}

/**
 * Caption rectangle of a placed item, in stage coordinates. A tiny bubble's
 * caption sits below the bubble: 5px gap, then CAPTION_PX of text (the
 * symbol on one line, the % on the next — see labelRect). A bubble with no
 * caption (extraBottom 0) has no rectangle.
 */
function captionRectOf(c) {
  const eb = c.extraBottom ?? 0;
  if (eb <= 0) return null;
  const half = c.extraSide ?? 0;
  return {
    xmin: c.x - half,
    xmax: c.x + half,
    ymin: c.y + c.r + 5,
    ymax: c.y + c.r + 5 + eb,
  };
}

function pointToRectGap(px, py, r) {
  const dx = Math.max(r.xmin - px, 0, px - r.xmax);
  const dy = Math.max(r.ymin - py, 0, py - r.ymax);
  return Math.hypot(dx, dy);
}

function rectRectGap(a, b) {
  const gx = Math.max(b.xmin - a.xmax, a.xmin - b.xmax);
  const gy = Math.max(b.ymin - a.ymax, a.ymin - b.ymax);
  if (gx <= 0 && gy <= 0) {
    // Overlap: negative penetration depth (the smaller overlap axis).
    return -Math.min(a.xmax - b.xmin, b.xmax - a.xmin, a.ymax - b.ymin, b.ymax - a.ymin);
  }
  return Math.hypot(Math.max(gx, 0), Math.max(gy, 0));
}

/**
 * Minimum gap between two footprints, where a footprint is the bubble's
 * disk plus its caption rectangle (tiny bubbles only). Negative = the
 * captions overlap each other or a caption overlaps the other bubble.
 * The plain disk-disk gap is one of the terms, so this never returns more
 * than edgeGap(a, b).
 */
export function footprintGap(a, b) {
  let g = edgeGap(a, b);
  const ra = captionRectOf(a);
  const rb = captionRectOf(b);
  if (ra) g = Math.min(g, pointToRectGap(b.x, b.y, ra) - b.r);
  if (rb) g = Math.min(g, pointToRectGap(a.x, a.y, rb) - a.r);
  if (ra && rb) g = Math.min(g, rectRectGap(ra, rb));
  return g;
}

/**
 * Push overlapping / too-close circles apart until every pair has at least
 * `gap` px between edges. `placed` is mutated in place (each {x, y, r,
 * extraBottom?}). Up to 50 passes; each pass pushes every violating pair
 * apart along its center axis by half the shortfall, then clamps each
 * circle back inside the rect. Returns true when a full pass finds no
 * violation. Deterministic: fixed pair order, no randomness.
 */
export function resolveCollisions(placed, rect, gap = BUBBLE_GAP_PX) {
  const clamp = (c) => {
    const eb = c.extraBottom ?? 0;
    // A tiny bubble's caption is wider than the bubble — clamp by the
    // caption's half-width, not the circle's radius, so the caption
    // cannot be pushed past the pad's edge.
    const half = Math.max(c.r, c.extraSide ?? 0);
    c.x = Math.max(rect.x + half, Math.min(rect.x + rect.w - half, c.x));
    c.y = Math.max(rect.y + c.r, Math.min(rect.y + rect.h - c.r - eb, c.y));
  };
  for (let pass = 0; pass < 50; pass++) {
    let clean = true;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const d = dist(a.x, a.y, b.x, b.y);
        // The gap is between footprints (disk + caption), not just disks:
        // a caption below one bubble must clear the bubble underneath it.
        const g = footprintGap(a, b);
        if (g >= gap - 1e-9) continue;
        clean = false;
        let ux = (b.x - a.x) / (d || 1);
        let uy = (b.y - a.y) / (d || 1);
        if (d === 0) {
          ux = 1;
          uy = 0;
        }
        const push = (gap - g) / 2;
        a.x -= ux * push;
        a.y -= uy * push;
        b.x += ux * push;
        b.y += uy * push;
        clamp(a);
        clamp(b);
      }
    }
    if (clean) return true;
  }
  return false;
}

/**
 * Free corners of a rect for one bubble (its disk + caption). A corner is
 * free when the bubble placed there clears every other bubble by the gap.
 * Corners are tried farthest-first from the bubble's current spot, so a
 * small bubble pushed out of a big one lands as far away as possible.
 * Returns { x, y } or null when the bubble fits in no corner.
 */
export function freeCornerPos(c, others, rect) {
  const half = Math.max(c.r, c.extraSide ?? 0);
  const eb = c.extraBottom ?? 0;
  const corners = [
    { x: rect.x + half, y: rect.y + c.r },
    { x: rect.x + rect.w - half, y: rect.y + c.r },
    { x: rect.x + half, y: rect.y + rect.h - c.r - eb },
    { x: rect.x + rect.w - half, y: rect.y + rect.h - c.r - eb },
  ];
  corners.sort((a, b) => dist(b.x, b.y, c.x, c.y) - dist(a.x, a.y, c.x, c.y));
  for (const p of corners) {
    const cand = { ...c, x: p.x, y: p.y };
    let ok = true;
    for (const o of others) {
      if (footprintGap(cand, o) < BUBBLE_GAP_PX - 1e-9) {
        ok = false;
        break;
      }
    }
    if (ok) return p;
  }
  return null;
}

/**
 * Last-resort guarantee: no two bubbles overlap. packCircles +
 * resolveCollisions already enforce the gap, so this is defense in depth
 * for a live sector with an extreme size range — a small bubble must never
 * sit on top of a big one. If a pair still overlaps, the smaller bubble is
 * pushed to the freest corner of the pad. The list is returned in the input
 * order and never shortened (a bubble with no free corner stays where it
 * is — that path is unreachable on a successful pack, which already fits).
 * Deterministic: pairs are scanned in input order, largest first.
 */
export function separateOverlaps(placed, rect) {
  // Work on copies that carry their original index, so the caller can map
  // the kept bubbles back to their tiles.
  const list = placed.map((c, idx) => ({ ...c, idx }));
  for (let round = 0; round < 10; round++) {
    let worst = null;
    let worstGap = 0;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const g = footprintGap(list[i], list[j]);
        if (g < -1e-9 && g < worstGap) {
          worstGap = g;
          worst = [i, j];
        }
      }
    }
    if (!worst) return list;
    const [i, j] = worst;
    const a = list[i];
    const b = list[j];
    // The smaller bubble moves (ties: the later one). The big one stays.
    const small = a.r <= b.r ? a : b;
    const others = list.filter((c) => c !== small);
    const corner = freeCornerPos(small, others, rect);
    if (corner) {
      small.x = corner.x;
      small.y = corner.y;
    } else {
      // No free corner: leave it (unreachable on a successful pack) and
      // stop, so the list is never shortened and the order never changes.
      return list;
    }
  }
  return list;
}

/**
 * Pack circles inside a rect. items: [{ r, extraBottom?, extraSide? }] —
 * extraBottom is the space a tiny bubble's caption needs below it,
 * extraSide is half the caption's width (the caption is wider than the
 * bubble). Every pair keeps at least BUBBLE_GAP_PX between edges (effective
 * radius r + GAP/2 in every distance check). Returns the placed circles as
 * [{ x, y, r }] (centers, same order as the input) or null when they cannot
 * fit at this scale. After placement the whole cluster is centered in the
 * pad (bounding box center -> pad center). Deterministic: same input, same
 * output. Largest first at the pad center, then each next circle at the
 * closest valid spot tangent to two placed circles (or one circle + a wall),
 * with a coarse grid scan as fallback.
 */
export function packCircles(items, rect) {
  const order = items.map((it, i) => ({ ...it, i })).sort((a, b) => b.r - a.r || a.i - b.i);
  const placed = new Map(); // index -> { x, y, r, extraBottom, extraSide }
  const cx0 = rect.x + rect.w / 2;
  const cy0 = rect.y + rect.h / 2;
  const eff = (r) => r + BUBBLE_GAP_PX / 2;
  const half = (it) => Math.max(it.r, it.extraSide ?? 0);

  function fits(x, y, r, extraBottom, extraSide, ignore) {
    const hw = Math.max(r, extraSide ?? 0);
    if (x - hw < rect.x || x + hw > rect.x + rect.w) return false;
    if (y - r < rect.y || y + r + (extraBottom ?? 0) > rect.y + rect.h) return false;
    for (const [j, c] of placed) {
      if (j === ignore) continue;
      // The footprint (disk + caption) must clear the placed footprint by
      // the gap — a caption below this bubble must not land on the bubble
      // underneath it.
      if (footprintGap({ x, y, r, extraBottom, extraSide }, c) < BUBBLE_GAP_PX - 1e-9) return false;
    }
    return true;
  }

  function tangentPoints(a, b, r) {
    // Points at distance a.r + r + GAP from a and b.r + r + GAP from b.
    const d = dist(a.x, a.y, b.x, b.y);
    const r1 = eff(a.r) + eff(r);
    const r2 = eff(b.r) + eff(r);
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
    const extraSide = item.extraSide ?? 0;
    const hw = Math.max(r, extraSide);
    if (placed.size === 0) {
      if (hw * 2 > rect.w || r * 2 + extraBottom > rect.h) return null;
      placed.set(item.i, { x: cx0, y: cy0, r, extraBottom, extraSide });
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
        { x: rect.x + hw, y: c.y },
        { x: rect.x + rect.w - hw, y: c.y },
        { x: c.x, y: rect.y + r },
        { x: c.x, y: rect.y + rect.h - r - extraBottom },
      ];
      for (const w of walls) {
        const dx = w.x - c.x;
        const need = eff(c.r) + eff(r);
        if (Math.abs(dx) > need) continue;
        const dy = Math.sqrt(Math.max(0, need * need - dx * dx));
        candidates.push({ x: w.x, y: c.y + dy });
        candidates.push({ x: w.x, y: c.y - dy });
      }
    }
    // Coarse grid scan as fallback (step ~ r/2, deterministic order).
    const step = Math.max(4, r / 2);
    for (let gy = rect.y + r; gy <= rect.y + rect.h - r - extraBottom + 1e-9; gy += step) {
      for (let gx = rect.x + hw; gx <= rect.x + rect.w - hw + 1e-9; gx += step) {
        candidates.push({ x: gx, y: gy });
      }
    }
    let best = null;
    let bestScore = Infinity;
    for (const cand of candidates) {
      if (!fits(cand.x, cand.y, r, extraBottom, extraSide)) continue;
      const score = dist(cand.x, cand.y, cx0, cy0);
      if (score < bestScore - 1e-9) {
        bestScore = score;
        best = cand;
      }
    }
    if (!best) return null;
    placed.set(item.i, { x: best.x, y: best.y, r, extraBottom, extraSide });
  }

  // Center the cluster: translate so the bounding box (true radii, captions
  // included — the caption's half-width on the sides, its height below) is
  // centered on the pad. A centered smaller box always stays inside the
  // pad, but verify anyway — a failure means scale down.
  const circles = [...placed.values()];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of circles) {
    const hw = Math.max(c.r, c.extraSide ?? 0);
    minX = Math.min(minX, c.x - hw);
    maxX = Math.max(maxX, c.x + hw);
    minY = Math.min(minY, c.y - c.r);
    maxY = Math.max(maxY, c.y + c.r + (c.extraBottom ?? 0));
  }
  const dx = cx0 - (minX + maxX) / 2;
  const dy = cy0 - (minY + maxY) / 2;
  for (const c of circles) {
    c.x += dx;
    c.y += dy;
  }
  for (const c of circles) {
    const hw = Math.max(c.r, c.extraSide ?? 0);
    if (
      c.x - hw < rect.x - 1e-9 ||
      c.x + hw > rect.x + rect.w + 1e-9 ||
      c.y - c.r < rect.y - 1e-9 ||
      c.y + c.r + (c.extraBottom ?? 0) > rect.y + rect.h + 1e-9
    ) {
      return null;
    }
  }
  return items.map((_, i) => {
    const c = placed.get(i);
    return { x: c.x, y: c.y, r: c.r };
  });
}

/**
 * Lay out one group's bubbles inside its pad. tiles: [{ volumeUsdH24,
 * symbol, ... }] (any order — the packer sorts by size). Returns
 * [{ x, y, d, tiny, capHalf? }] in the input order, or null when even a 40%
 * scale does not fit. Each scale attempt also runs resolveCollisions as a
 * safety net. Two guards keep one bad tile from blanking the whole group:
 * a diameter larger than the pad is capped to it (a $20M-volume token in a
 * 261px live pad used to make packBubbles return null), and a missing
 * volume renders at the minimum diameter (diameterFor never returns NaN).
 */
export function packBubbles(tiles, pad) {
  // The inner rect is inset 12px from the pad on the sides and bottom
  // (34px on top for the header, which wraps to 2 lines for a long sector
  // name): every bubble — including the largest — keeps 12px clear of the
  // pad edge, so nothing is ever clipped by it.
  const rect = { x: pad.x + 12, y: pad.y + 34, w: pad.w - 24, h: pad.h - 46 };
  for (let scale = 1; scale >= 0.4; scale -= 0.1) {
    const items = tiles.map((t) => {
      // Cap the base diameter to the pad, then scale: a huge bubble shrinks
      // with the rest instead of staying stuck at pad width forever.
      const base = Math.min(diameterFor(t.volumeUsdH24), rect.w, rect.h);
      const d = base * scale;
      const tiny = d < TINY_MAX_D;
      return {
        r: d / 2,
        extraBottom: tiny ? CAPTION_PX : 0,
        extraSide: tiny ? captionHalfWidth(t.symbol) : 0,
        d,
      };
    });
    const placed = packCircles(items, rect);
    if (!placed) continue;
    const withBottom = placed.map((p, i) => ({
      ...p,
      extraBottom: items[i].extraBottom,
      extraSide: items[i].extraSide,
    }));
    if (!resolveCollisions(withBottom, rect)) continue;
    // packCircles centers the cluster in the inner rect, which sits 10px
    // below the pad center (28px header clearance on top, 8px at the
    // bottom). Re-center on the PAD center instead, as long as every bubble
    // still clears the header (stays inside the inner rect); otherwise keep
    // the inner-rect centering. A pure translation preserves the gaps.
    const padCx = pad.x + pad.w / 2;
    const padCy = pad.y + pad.h / 2;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of withBottom) {
      const hw = Math.max(c.r, c.extraSide ?? 0);
      minX = Math.min(minX, c.x - hw);
      maxX = Math.max(maxX, c.x + hw);
      minY = Math.min(minY, c.y - c.r);
      maxY = Math.max(maxY, c.y + c.r + (c.extraBottom ?? 0));
    }
    const dx = padCx - (minX + maxX) / 2;
    const dy = padCy - (minY + maxY) / 2;
    const shifted = withBottom.every((c) => {
      const hw = Math.max(c.r, c.extraSide ?? 0);
      return (
        c.x + dx - hw >= rect.x - 1e-9 &&
        c.x + dx + hw <= rect.x + rect.w + 1e-9 &&
        c.y + dy - c.r >= rect.y - 1e-9 &&
        c.y + dy + c.r + (c.extraBottom ?? 0) <= rect.y + rect.h + 1e-9
      );
    });
    if (shifted) {
      for (const c of withBottom) {
        c.x += dx;
        c.y += dy;
      }
    }
    // Last-resort guarantee (defense in depth — the packer + the collision
    // pass already enforce the gap): a small bubble never sits on top of a
    // big one. An overlap here is pushed to a free corner.
    // separateOverlaps carries each bubble's original index, so the result
    // maps back to its tile.
    const separated = separateOverlaps(withBottom, rect);
    return separated.map((p) => ({
      x: p.x,
      y: p.y,
      d: items[p.idx].d,
      tiny: items[p.idx].d < TINY_MAX_D,
      // The tooltip blocker needs the real caption width for tiny bubbles.
      ...(items[p.idx].d < TINY_MAX_D ? { capHalf: items[p.idx].extraSide } : {}),
    }));
  }
  return null;
}

/**
 * Pack every group against its pad and drop the ones that cannot pack.
 * The page never draws an empty pad: it renders only the groups this
 * returns, and in live mode it reflows the layout without the dropped
 * groups so the rest fill the stage. (The packer caps diameters and never
 * returns NaN, so a drop should not happen — this is the safety net.)
 */
/**
 * Cap a group's tiles. Only the Onchain pad is capped: it shows the top
 * MAX_PAD_BUBBLES tiles by 24h volume and counts the rest (shown as a "+N more"
 * chip in the pad header, never as bubbles). Other groups pass through
 * unchanged. Returns { tiles, more }.
 */
export function capGroupTiles(name, tiles, cap = MAX_PAD_BUBBLES) {
  const list = tiles ?? [];
  if (name !== ONCHAIN_GROUP || list.length <= cap) return { tiles: list, more: 0 };
  const sorted = [...list].sort((a, b) => (b.volumeUsdH24 ?? 0) - (a.volumeUsdH24 ?? 0));
  return { tiles: sorted.slice(0, cap), more: list.length - cap };
}

export function visibleGroups(groups, pads) {
  return groups
    .map((g, gi) => {
      let { tiles, more } = capGroupTiles(g.name, g.tiles ?? []);
      let placed = packBubbles(tiles, pads[gi]);
      // A crowded category pad that cannot fit all its bubbles with
      // readable captions renders its top MAX_PAD_BUBBLES instead of
      // dropping the whole pad (the rest become the "+N more" chip).
      if (!placed && tiles.length > MAX_PAD_BUBBLES) {
        const top = [...tiles]
          .sort((a, b) => (b.volumeUsdH24 ?? 0) - (a.volumeUsdH24 ?? 0))
          .slice(0, MAX_PAD_BUBBLES);
        placed = packBubbles(top, pads[gi]);
        if (placed) {
          more += tiles.length - MAX_PAD_BUBBLES;
          tiles = top;
        }
      }
      return { group: g, pad: pads[gi], placed, tiles, more };
    })
    .filter((s) => s.placed);
}

// ------------------------------------------------------ tooltip placement

/** Logo rect of a placed bubble (logoSizeFor(d) circle, centered). */
export function logoRect(b) {
  const s = logoSizeFor(b.d);
  return { x: b.x - s / 2, y: b.y - s / 2, w: s, h: s };
}

/**
 * Label rect of a placed bubble (approximate). Big bubbles: the symbol + %
 * text under the logo, inside the bubble. Tiny bubbles: the caption below
 * the bubble.
 */
export function labelRect(b) {
  if (b.tiny) {
    const half = b.capHalf ?? 30;
    return { x: b.x - half, y: b.y + b.d / 2 + 5, w: half * 2, h: CAPTION_PX };
  }
  const ls = logoSizeFor(b.d);
  return { x: b.x - b.d * 0.35, y: b.y + ls / 2 - 6, w: b.d * 0.7, h: 30 };
}

function rectsOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function overlapArea(a, b) {
  if (!rectsOverlap(a, b)) return 0;
  return (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * (Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
}

/**
 * Place a tooltip for one bubble so it never covers another bubble's logo
 * or label — or the hovered bubble's own logo/label. Candidates: right,
 * left, top, bottom (that tie-break order), each with small slides to dodge
 * a neighbour. Every candidate is scored on its CLAMPED rect (the tooltip
 * renders clamped inside the stage): the overlap area with all blockers
 * dominates — a tooltip that covers a logo is always worse than one that
 * needs clamping back inside the stage, so the overlap term outweighs the
 * 1000 penalty for a natural position outside the stage. (Scoring the
 * natural rect hid the real bug: a "left" tooltip whose natural x is
 * off-stage gets clamped back over the hovered token's own logo.) Among
 * equal scores the first candidate in iteration order wins (right, left,
 * top, bottom, then smallest slide). Returns { side, x, y } (top-left,
 * stage coords, already clamped inside the stage).
 */
export function placeTooltip(bubble, others, stage) {
  const d = bubble.d;
  // Blockers are every other bubble's logo/label — plus the hovered
  // bubble's own logo/label. A tooltip must not cover the token it
  // belongs to either: a "bottom" tooltip for a tiny bubble would sit on
  // its own caption, and a clamped tooltip near the stage edge could be
  // pushed back over its own logo.
  const blockers = [logoRect(bubble), labelRect(bubble), ...others.flatMap((o) => [logoRect(o), labelRect(o)])];
  // Slides dodge a neighbour: quarter and half the tooltip size, small
  // first. The half-size slide matters — PIXEL's only clean spot is a
  // "top" tooltip slid half a width left (the quarter slides still clip
  // MEW's logo, and the "left" spot clamps back over PIXEL's own logo).
  const slides = [0, -TIP_W / 4, TIP_W / 4, -TIP_W / 2, TIP_W / 2];
  const vSlides = [0, -TIP_H / 4, TIP_H / 4, -TIP_H / 2, TIP_H / 2];
  const candidates = [];
  for (const s of vSlides) {
    candidates.push({ side: "right", x: bubble.x + d / 2 + 14, y: bubble.y - TIP_H / 2 + s });
  }
  for (const s of vSlides) {
    candidates.push({ side: "left", x: bubble.x - d / 2 - 14 - TIP_W, y: bubble.y - TIP_H / 2 + s });
  }
  for (const s of slides) {
    candidates.push({ side: "top", x: bubble.x - TIP_W / 2 + s, y: bubble.y - d / 2 - 14 - TIP_H });
  }
  for (const s of slides) {
    candidates.push({ side: "bottom", x: bubble.x - TIP_W / 2 + s, y: bubble.y + d / 2 + 14 });
  }
  let best = null;
  let bestScore = Infinity;
  for (const cand of candidates) {
    // Score the CLAMPED rect, not the natural one: the tooltip renders
    // clamped inside the stage, and scoring the natural rect hid the real
    // bug — a "left" tooltip whose natural x is off-stage gets clamped
    // back over the hovered token's own logo (PIXEL: 592px² of its logo
    // plus 970px² of its label). The clamped position is what the user sees.
    const cx = Math.max(0, Math.min(stage.w - TIP_W, cand.x));
    const cy = Math.max(0, Math.min(stage.h - TIP_H, cand.y));
    const rect = { x: cx, y: cy, w: TIP_W, h: TIP_H };
    const outside = cand.x < 0 || cand.y < 0 || cand.x + TIP_W > stage.w || cand.y + TIP_H > stage.h;
    let overlap = 0;
    for (const bl of blockers) overlap += overlapArea(rect, bl);
    // Overlap dominates: a clean clamped spot beats any covered logo.
    const score = overlap * 1e6 + (outside ? 1000 : 0);
    if (score < bestScore - 1e-9) {
      bestScore = score;
      best = { side: cand.side, x: cx, y: cy };
    }
  }
  // best is already clamped inside the stage.
  return best;
}

// ------------------------------------------------------------ pad layout

/**
 * Dynamic pad grid for the live map: pads fill the stage, 12px gaps.
 * n=1 fills the whole stage. Returns [{ name, x, y, w, h }] in input order.
 */
export function layoutPads(groupNames, stageW, stageH) {
  const n = groupNames.length;
  if (n === 0) return [];
  const GAP = 12;
  if (n === 1) {
    return [{ name: groupNames[0], x: GAP, y: GAP, w: stageW - 2 * GAP, h: stageH - 2 * GAP }];
  }
  const cols = Math.ceil(Math.sqrt((n * stageW) / stageH));
  const rows = Math.ceil(n / cols);
  const w = (stageW - (cols + 1) * GAP) / cols;
  const h = (stageH - (rows + 1) * GAP) / rows;
  return groupNames.map((name, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return { name, x: GAP + col * (w + GAP), y: GAP + row * (h + GAP), w, h };
  });
}
