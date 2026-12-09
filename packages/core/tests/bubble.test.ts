// Tests for the v7 bubble map (apps/web/bubble.js + map.html + map fixture).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  packCircles,
  packBubbles,
  visibleGroups,
  diameterFor,
  captionHalfWidth,
  fillAlpha,
  bubbleColors,
  logoSizeFor,
  metaFontFor,
  chipClassFor,
  fmtUsd,
  fmtPrice,
  padRect,
  PAD_RECTS,
  STAGE_W,
  STAGE_H,
  TINY_MAX_D,
  CAPTION_PX,
  BUBBLE_GAP_PX,
  TIP_W,
  TIP_H,
  edgeGap,
  footprintGap,
  resolveCollisions,
  separateOverlaps,
  freeCornerPos,
  logoRect,
  labelRect,
  placeTooltip,
  layoutPads,
  capGroupTiles,
  ONCHAIN_GROUP,
  MAX_PAD_BUBBLES,
  type PlacedCircle,
  type PadRect,
  type PlacedBubble,
} from "../../../apps/web/bubble.js";

function noOverlaps(placed: PlacedCircle[]) {
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const d = Math.hypot(placed[i].x - placed[j].x, placed[i].y - placed[j].y);
      assert.ok(d >= placed[i].r + placed[j].r - 1e-6, `circles ${i} and ${j} overlap (d=${d})`);
    }
  }
}

function inside(placed: PlacedCircle[], rect: PadRect, extraBottom = 0) {
  for (const p of placed) {
    assert.ok(p.x - p.r >= rect.x - 1e-6 && p.x + p.r <= rect.x + rect.w + 1e-6, "circle escapes horizontally");
    assert.ok(p.y - p.r >= rect.y - 1e-6 && p.y + p.r + extraBottom <= rect.y + rect.h + 1e-6, "circle escapes vertically");
  }
}

describe("bubble sizing (v7 mockup scale)", () => {
  it("diameter: area ∝ 24h volume — BONK 1.8M ≈ 240px, ORBIT 55k ≈ 42px", () => {
    assert.ok(Math.abs(diameterFor(1_800_000) - 240) <= 2);
    assert.ok(Math.abs(diameterFor(55_000) - 42) <= 2);
    assert.ok(diameterFor(640_000) > diameterFor(420_000));
    assert.ok(diameterFor(420_000) > diameterFor(210_000));
  });

  it("fill alpha grows with |% change| and caps at 0.45", () => {
    assert.ok(Math.abs(fillAlpha(0.6) - 0.16) < 0.01);
    assert.ok(Math.abs(fillAlpha(22) - 0.43) < 0.01);
    assert.equal(fillAlpha(100), 0.45);
    assert.ok(fillAlpha(16.2) > fillAlpha(3.8));
  });

  it("colors: green up, red down, border stronger than fill", () => {
    const up = bubbleColors(5);
    const dn = bubbleColors(-5);
    assert.ok(up.fill.startsWith("rgba(94,230,168,"));
    assert.ok(dn.fill.startsWith("rgba(255,92,122,"));
    assert.ok(up.up && !dn.up);
    const fillA = Number(up.fill.split(",")[3].replace(")", ""));
    const borderA = Number(up.border.split(",")[3].replace(")", ""));
    assert.ok(borderA > fillA);
  });

  it("logo size follows the mockup ratios (big ≈ 0.31d+6, tiny ≈ 0.6d)", () => {
    assert.ok(logoSizeFor(240) >= 75 && logoSizeFor(240) <= 85); // mockup 78
    assert.ok(logoSizeFor(144) >= 48 && logoSizeFor(144) <= 54); // mockup 52
    assert.ok(logoSizeFor(54) >= 30 && logoSizeFor(54) <= 34); // mockup 32
    assert.ok(logoSizeFor(42) >= 24 && logoSizeFor(42) <= 28); // mockup 26
  });

  it("meta fonts stay in range and grow with the bubble", () => {
    const big = metaFontFor(240);
    const small = metaFontFor(72);
    assert.equal(big.symbol, 18);
    assert.equal(big.pct, 20);
    assert.ok(small.symbol >= 9 && small.symbol <= 11);
    assert.ok(small.pct >= 11 && small.pct <= 12);
  });

  it("chip class matches live.html (New pool=new, Sector=cat, Unknown=low)", () => {
    assert.equal(chipClassFor("New pool"), "new");
    assert.equal(chipClassFor("Sector rotation"), "cat");
    assert.equal(chipClassFor("Whale-thin liquidity"), "flag");
    assert.equal(chipClassFor("Unknown"), "low");
  });

  it("formatters match the core rules ($210k, $1.8M, $0.00412)", () => {
    assert.equal(fmtUsd(210_000), "$210k");
    assert.equal(fmtUsd(1_800_000), "$1.8M");
    assert.equal(fmtUsd(55_000), "$55k");
    assert.equal(fmtPrice(0.00412), "$0.00412");
    assert.equal(fmtPrice(1.22), "$1.22");
    assert.equal(fmtPrice(0.000018), "$0.000018");
  });

  it("pad rects match the mockup; unknown groups stack below", () => {
    assert.deepEqual(padRect("Solana Meme"), PAD_RECTS["Solana Meme"]);
    assert.deepEqual(padRect("Solana Meme"), { x: 48, y: 12, w: 470, h: 540 });
    assert.deepEqual(padRect("DeFi"), { x: 804, y: 12, w: 290, h: 430 });
    const extra = padRect("Some New Category", 0);
    assert.ok(extra.y >= 664, "extra pad goes below the five known pads");
  });
});

describe("circle packing", () => {
  it("one circle is centered", () => {
    const rect = { x: 0, y: 0, w: 200, h: 100 };
    const placed = packCircles([{ r: 30 }], rect);
    assert.ok(placed);
    const [c] = placed;
    assert.deepEqual(c, { x: 100, y: 50, r: 30 });
  });

  it("two circles: no overlap, both inside, deterministic", () => {
    // NOTE: the old 200x100 rect cannot host a 10px gap — the biggest circle
    // sits at the pad center and the farthest corner is only 72.8px away,
    // short of the 40+30+10=80px the gap needs. 240x120 keeps the same
    // intent (two circles pack cleanly) with room for the gap.
    const rect = { x: 0, y: 0, w: 240, h: 120 };
    const a = packCircles([{ r: 40 }, { r: 30 }], rect);
    const b = packCircles([{ r: 40 }, { r: 30 }], rect);
    assert.deepEqual(a, b);
    if (!a) assert.fail("two circles must fit");
    noOverlaps(a);
    inside(a, rect);
  });

  it("the Meme set (5 bubbles) packs without overlaps inside its pad", () => {
    const pad = PAD_RECTS["Solana Meme"];
    const rect = { x: pad.x + 8, y: pad.y + 28, w: pad.w - 16, h: pad.h - 36 };
    const vols = [1_800_000, 420_000, 210_000, 190_000, 160_000]; // BONK WIF PIXEL POPCAT MEW
    const items = vols.map((v) => ({ r: diameterFor(v) / 2 }));
    const placed = packCircles(items, rect);
    if (!placed) assert.fail("Meme set must fit");
    noOverlaps(placed);
    inside(placed, rect);
  });

  it("returns null when a circle is bigger than the pad", () => {
    assert.equal(packCircles([{ r: 300 }], { x: 0, y: 0, w: 100, h: 100 }), null);
  });

  it("tiny bubbles keep room for their caption below", () => {
    const rect = { x: 0, y: 0, w: 200, h: 100 };
    const placed = packCircles([{ r: 21, extraBottom: 24 }], rect);
    assert.ok(placed);
    assert.ok(placed[0].y + 21 + 24 <= 100);
  });

  it("packBubbles: the fixture Meme group lays out, none tiny", () => {
    const tiles = [
      { volumeUsdH24: 210_000 }, { volumeUsdH24: 1_800_000 }, { volumeUsdH24: 420_000 },
      { volumeUsdH24: 190_000 }, { volumeUsdH24: 160_000 },
    ];
    const out = packBubbles(tiles, PAD_RECTS["Solana Meme"]);
    assert.ok(out, "must fit");
    assert.equal(out.length, 5);
    assert.ok(out.every((b) => !b.tiny), "smallest Meme bubble is 72px, above the tiny line");
    noOverlaps(out.map((b) => ({ x: b.x, y: b.y, r: b.d / 2 })));
    // Biggest bubble (BONK, 1.8M vol) is the widest.
    const bonk = out[1];
    assert.ok(Math.abs(bonk.d - 240) <= 2);
  });

  it("packBubbles: a lone tiny token (ORBIT) is centered and flagged tiny", () => {
    const out = packBubbles([{ volumeUsdH24: 55_000 }], PAD_RECTS["Onchain, unlisted"]);
    assert.ok(out);
    assert.equal(out.length, 1);
    assert.ok(out[0].tiny);
    assert.ok(Math.abs(out[0].d - 42) <= 2);
  });
});

describe("bubble map fixture + page", () => {
  it("map fixture: every tile has priceUsd + label + logoUrl", () => {
    const map = JSON.parse(readFileSync(resolve("fixtures", "map.json"), "utf-8")) as {
      groups: { tiles: { symbol: string; priceUsd: number; label: string; logoUrl?: string | null }[] }[];
    };
    const tiles = map.groups.flatMap((g) => g.tiles);
    assert.equal(tiles.length, 11);
    for (const t of tiles) {
      assert.equal(typeof t.priceUsd, "number", `${t.symbol} needs priceUsd`);
      assert.equal(typeof t.label, "string", `${t.symbol} needs label`);
      assert.ok("logoUrl" in t, `${t.symbol} needs logoUrl`);
    }
    const bySym = Object.fromEntries(tiles.map((t) => [t.symbol, t]));
    assert.equal(bySym.PIXEL.label, "New pool");
    assert.equal(bySym.BONK.label, "Unknown"); // category -2.1% is below the 3% sector bar
    assert.equal(bySym.PIXEL.priceUsd, 0.00412);
    assert.equal(bySym.BONK.priceUsd, 0.000018);
    assert.equal(bySym.ORBIT.priceUsd, 0.071);
    assert.ok(tiles.filter((t) => t.logoUrl).length >= 8);
  });

  it("map page: bubble stage, tooltip, hover ring, no treemap left", () => {
    const html = readFileSync(resolve("apps/web/map.html"), "utf-8");
    assert.ok(html.includes('id="stage"'), "stage exists");
    assert.ok(html.includes('from "./bubble.js"'), "loads the packer");
    assert.ok(html.includes("packBubbles"), "renders via the packer");
    assert.ok(html.includes('class="tip"') || html.includes("makeTip"), "tooltip exists");
    assert.ok(html.includes(".bubble:hover .tip"), "tooltip shows on hover");
    assert.ok(html.includes(".bubble:hover,.bubble.on"), "hover ring exists");
    assert.ok(html.includes("live.html"), "bubbles link to the Live brief");
    assert.ok(!html.includes('class="card treemap"'), "treemap card is gone");
    assert.ok(!html.includes('class="tree"'), "treemap grid is gone");
    assert.ok(html.includes("GERAK · Long Tail · AI Agents"), "footer has the new text");
    assert.ok(html.includes("Bubble <strong>size</strong>"), "legend talks about bubbles");
  });
});

describe("bubble gap + centering (A1)", () => {
  function minEdgeGap(placed: PlacedCircle[]) {
    let min = Infinity;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        min = Math.min(min, edgeGap(placed[i], placed[j]));
      }
    }
    return min;
  }

  it("fixture Meme set: min edge gap >= 10px, all inside, cluster centered on the pad", () => {
    const map = JSON.parse(readFileSync(resolve("fixtures", "map.json"), "utf-8")) as {
      groups: { name: string; tiles: { symbol: string; volumeUsdH24: number }[] }[];
    };
    const meme = map.groups.find((g) => g.name === "Solana Meme")!;
    const pad = PAD_RECTS["Solana Meme"];
    const placed = packBubbles(meme.tiles, pad);
    assert.ok(placed, "Meme set must fit");
    const circles = placed.map((b) => ({ x: b.x, y: b.y, r: b.d / 2 }));
    assert.ok(minEdgeGap(circles) >= BUBBLE_GAP_PX - 0.01, `min edge gap ${minEdgeGap(circles)}`);
    for (const c of circles) {
      assert.ok(c.x - c.r >= pad.x - 1e-6 && c.x + c.r <= pad.x + pad.w + 1e-6, "inside pad horizontally");
      assert.ok(c.y - c.r >= pad.y - 1e-6 && c.y + c.r <= pad.y + pad.h + 1e-6, "inside pad vertically");
    }
    const xs = circles.flatMap((c) => [c.x - c.r, c.x + c.r]);
    const ys = circles.flatMap((c) => [c.y - c.r, c.y + c.r]);
    const bcx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const bcy = (Math.min(...ys) + Math.max(...ys)) / 2;
    assert.ok(Math.abs(bcx - (pad.x + pad.w / 2)) <= 2, `bbox center x ${bcx} vs pad ${pad.x + pad.w / 2}`);
    assert.ok(Math.abs(bcy - (pad.y + pad.h / 2)) <= 2, `bbox center y ${bcy} vs pad ${pad.y + pad.h / 2}`);
  });

  it("stress: 8 circles in 300x300, no overlap, gap >= 10, all inside", () => {
    const rect = { x: 0, y: 0, w: 300, h: 300 };
    const placed = packCircles([60, 45, 40, 35, 30, 25, 20, 15].map((r) => ({ r })), rect);
    assert.ok(placed, "stress set must fit");
    assert.ok(minEdgeGap(placed) >= BUBBLE_GAP_PX - 0.01, `min edge gap ${minEdgeGap(placed)}`);
    inside(placed, rect);
  });

  it("resolveCollisions pushes a too-close pair apart to the gap", () => {
    const rect = { x: 0, y: 0, w: 200, h: 200 };
    const placed = [{ x: 50, y: 100, r: 30 }, { x: 100, y: 100, r: 30 }];
    assert.ok(edgeGap(placed[0], placed[1]) < BUBBLE_GAP_PX);
    assert.equal(resolveCollisions(placed, rect), true);
    assert.ok(edgeGap(placed[0], placed[1]) >= BUBBLE_GAP_PX - 0.01);
    inside(placed, rect);
  });
});

describe("tooltip placement (A2)", () => {
  interface Packed {
    symbol: string;
    group: string;
    pos: PlacedBubble;
  }

  function packedFixture(): Packed[] {
    const map = JSON.parse(readFileSync(resolve("fixtures", "map.json"), "utf-8")) as {
      groups: { name: string; tiles: { symbol: string; volumeUsdH24: number }[] }[];
    };
    const all: Packed[] = [];
    for (const g of map.groups) {
      const placed = packBubbles(g.tiles, PAD_RECTS[g.name]);
      assert.ok(placed, `${g.name} must fit`);
      g.tiles.forEach((t, i) => all.push({ symbol: t.symbol, group: g.name, pos: placed[i] }));
    }
    return all;
  }

  function rectsOverlap(
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number },
  ) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  }

  it("every tooltip stays inside the stage and covers no other logo/label", () => {
    const all = packedFixture();
    for (const item of all) {
      const others = all.filter((x) => x !== item).map((x) => x.pos);
      const tip = placeTooltip(item.pos, others, { w: STAGE_W, h: STAGE_H });
      const rect = { x: tip.x, y: tip.y, w: TIP_W, h: TIP_H };
      assert.ok(
        rect.x >= 0 && rect.y >= 0 && rect.x + TIP_W <= STAGE_W && rect.y + TIP_H <= STAGE_H,
        `${item.symbol} tooltip escapes the stage`,
      );
      for (const o of others) {
        for (const bl of [logoRect(o), labelRect(o)]) {
          assert.ok(!rectsOverlap(rect, bl), `${item.symbol} tooltip covers a neighbour's logo/label`);
        }
      }
    }
  });

  it("PIXEL takes the best free side — top, not right (BONK blocks the right)", () => {
    // BONK (d≈240) sits immediately right of PIXEL, so a right tooltip
    // would cover BONK's logo — the exact bug A2 fixes. The "left" spot
    // looks free on its natural rect, but its natural x is off-stage and
    // clamping it back covers PIXEL's own logo (592px²) and label
    // (970px²) — the A5 bug. So the scorer picks "top", slid half a
    // tooltip width left, which is clean of every logo and label.
    const all = packedFixture();
    const pixel = all.find((x) => x.symbol === "PIXEL")!;
    const others = all.filter((x) => x !== pixel).map((x) => x.pos);
    const tip = placeTooltip(pixel.pos, others, { w: STAGE_W, h: STAGE_H });
    assert.equal(tip.side, "top");
  });

  it("a right-edge bubble (JUP in DeFi) does not get side 'right'", () => {
    const all = packedFixture();
    const jup = all.find((x) => x.symbol === "JUP")!;
    const others = all.filter((x) => x !== jup).map((x) => x.pos);
    const tip = placeTooltip(jup.pos, others, { w: STAGE_W, h: STAGE_H });
    assert.notEqual(tip.side, "right");
  });
});

describe("layoutPads (live mode grid)", () => {
  function checkPads(pads: { name: string; x: number; y: number; w: number; h: number }[]) {
    for (const p of pads) {
      assert.ok(
        p.x >= 0 && p.y >= 0 && p.x + p.w <= STAGE_W + 1e-6 && p.y + p.h <= STAGE_H + 1e-6,
        `${p.name} escapes the stage`,
      );
    }
    for (let i = 0; i < pads.length; i++) {
      for (let j = i + 1; j < pads.length; j++) {
        const a = pads[i];
        const b = pads[j];
        assert.ok(
          a.x + a.w <= b.x + 1e-6 || b.x + b.w <= a.x + 1e-6 || a.y + a.h <= b.y + 1e-6 || b.y + b.h <= a.y + 1e-6,
          `${a.name} overlaps ${b.name}`,
        );
      }
    }
  }

  it("n=1 fills the whole stage", () => {
    const [p] = layoutPads(["A"], STAGE_W, STAGE_H);
    assert.equal(p.name, "A");
    assert.ok(p.x <= 12 && p.y <= 12 && p.x + p.w >= STAGE_W - 12 && p.y + p.h >= STAGE_H - 12);
  });

  it("n=2, n=5, n=7: no overlaps, all inside, names in input order", () => {
    for (const names of [
      ["A", "B"],
      ["A", "B", "C", "D", "E"],
      ["A", "B", "C", "D", "E", "F", "G"],
    ]) {
      const pads = layoutPads(names, STAGE_W, STAGE_H);
      assert.equal(pads.length, names.length);
      assert.deepEqual(pads.map((p) => p.name), names);
      checkPads(pads);
    }
  });
});

describe("live map layout fixes (15:03 WIB screenshot)", () => {
  // The live Map showed two empty pads (Onchain, unlisted + Solana
  // Ecosystem) and the SINGULARITY caption hanging past the AI pad's left
  // edge. Root causes: diameterFor returned NaN for a missing volume, a
  // $20M-volume token was bigger than its 261px live pad at every scale,
  // and the packer never reserved the caption's width.
  const livePad = { x: 12, y: 332, w: 261.5, h: 308 }; // one cell of the 4x2 live grid

  it("diameterFor: a missing/invalid volume renders at the minimum, never NaN", () => {
    for (const v of [undefined, null, Number.NaN, -5, 0]) {
      assert.equal(diameterFor(v as number), 28, `volume ${String(v)}`);
    }
    assert.ok(diameterFor(1_800_000) > 200);
  });

  it("packBubbles: a $20M-volume token is capped to its pad, the group still renders", () => {
    const tiles = [
      { symbol: "WHALE", volumeUsdH24: 20_000_000 },
      { symbol: "A", volumeUsdH24: 100_000 },
      { symbol: "B", volumeUsdH24: 80_000 },
    ];
    const out = packBubbles(tiles, livePad);
    assert.ok(out, "must not return null");
    assert.equal(out.length, 3);
    assert.ok(out[0].d <= livePad.w + 1e-6, `huge bubble capped to the pad (d=${out[0].d})`);
    noOverlaps(out.map((b) => ({ x: b.x, y: b.y, r: b.d / 2 })));
  });

  it("packBubbles: a tile with no volume does not blank its group", () => {
    const tiles = [
      { symbol: "NOVOL", volumeUsdH24: undefined },
      { symbol: "A", volumeUsdH24: 100_000 },
      { symbol: "B", volumeUsdH24: 80_000 },
    ];
    const out = packBubbles(tiles, livePad);
    assert.ok(out, "must not return null");
    assert.equal(out[0].d, 28);
    assert.ok(out[0].tiny);
  });

  it("packBubbles: a dense group (20 / 50 tiles) still renders its top 8", () => {
    // With captions counted as footprints, 20 tiny bubbles cannot fit a
    // 261px pad — visibleGroups renders the top 8 by 24h volume instead
    // of dropping the whole pad (the rest become the "+N more" chip).
    for (const n of [20, 50]) {
      const tiles = Array.from({ length: n }, (_, i) => ({
        symbol: `T${i + 1}`,
        volumeUsdH24: 25_000 + (i % 10) * 12_000,
      }));
      const shown = visibleGroups([{ name: "Solana Meme", tiles }], [livePad]);
      assert.equal(shown.length, 1, `${n} tiles must still render a pad`);
      assert.equal(shown[0].placed.length, 8, `${n} tiles render the top 8`);
      assert.equal(shown[0].more, n - 8, `${n} tiles count the rest`);
      assert.equal(shown[0].tiles.length, 8);
      noOverlaps(shown[0].placed.map((b) => ({ x: b.x, y: b.y, r: b.d / 2 })));
    }
  });

  it("captions stay inside the pad — the SINGULARITY case (ALCH + SINGULARITY + TAI)", () => {
    const tiles = [
      { symbol: "ALCH", volumeUsdH24: 1_250_000 },
      { symbol: "SINGULARITY", volumeUsdH24: 45_000 },
      { symbol: "TAI", volumeUsdH24: 30_000 },
    ];
    const out = packBubbles(tiles, livePad);
    assert.ok(out, "must pack");
    for (const [i, b] of out.entries()) {
      if (!b.tiny) continue;
      const half = b.capHalf ?? captionHalfWidth(tiles[i].symbol);
      assert.ok(b.x - half >= livePad.x - 1e-6, `${tiles[i].symbol} caption past the pad's left edge`);
      assert.ok(b.x + half <= livePad.x + livePad.w + 1e-6, `${tiles[i].symbol} caption past the pad's right edge`);
      assert.ok(
        b.y + b.d / 2 + 5 + CAPTION_PX <= livePad.y + livePad.h + 1e-6,
        `${tiles[i].symbol} caption past the pad's bottom edge`,
      );
    }
    // The caption half-width itself: SINGULARITY (11 chars) is wider than
    // the old fixed 30px label rect.
    assert.ok(captionHalfWidth("SINGULARITY") > 30);
    assert.equal(captionHalfWidth("TAI"), 25);
  });

  it("labelRect uses the real caption width for tiny bubbles", () => {
    const r = labelRect({ x: 100, y: 100, d: 38, tiny: true, capHalf: 46.5 });
    assert.equal(r.x, 53.5);
    assert.equal(r.w, 93);
    assert.equal(r.h, CAPTION_PX);
  });

  it("formatters never throw on a missing value — one bad tile must not blank the map", () => {
    // The tooltip calls fmtUsd on the raw JSON volume; a null volume used
    // to throw here, abort render(), and show "Map failed to load" with
    // all eight pads empty.
    for (const v of [undefined, null, Number.NaN]) {
      assert.equal(fmtUsd(v as number), "$0", `fmtUsd(${String(v)})`);
      assert.equal(fmtPrice(v as number), "$0", `fmtPrice(${String(v)})`);
    }
    assert.equal(fmtUsd(2_100_000), "$2.1M");
    assert.equal(fmtPrice(0.0003782524042), "$0.0003783");
  });
});

describe("final polish (12px padding, hovered tooltip, no empty pads)", () => {
  const livePad = { x: 12, y: 332, w: 261.5, h: 308 }; // one cell of the 4x2 live grid

  it("largest bubble fits with 12px padding — ALCH no longer crowds SINGULARITY and TAI", () => {
    const tiles = [
      { symbol: "ALCH", volumeUsdH24: 1_250_000 },
      { symbol: "SINGULARITY", volumeUsdH24: 45_000 },
      { symbol: "TAI", volumeUsdH24: 30_000 },
    ];
    const out = packBubbles(tiles, livePad);
    assert.ok(out, "must pack");
    for (const b of out) {
      const r = b.d / 2;
      assert.ok(b.x - r >= livePad.x + 12 - 1e-6, `left edge < 12px (d=${b.d})`);
      assert.ok(b.x + r <= livePad.x + livePad.w - 12 + 1e-6, `right edge < 12px (d=${b.d})`);
      assert.ok(b.y - r >= livePad.y + 28 - 1e-6, `top edge inside the header (d=${b.d})`);
      assert.ok(b.y + r <= livePad.y + livePad.h - 12 + 1e-6, `bottom edge < 12px (d=${b.d})`);
    }
    const biggest = Math.max(...out.map((b) => b.d));
    assert.ok(biggest <= livePad.w - 24 + 1e-6, `largest bubble d=${biggest} exceeds pad width - 24`);
    noOverlaps(out.map((b) => ({ x: b.x, y: b.y, r: b.d / 2 })));
  });

  it("a tooltip never covers the hovered token's own logo or label", () => {
    const map = JSON.parse(readFileSync(resolve("fixtures", "map.json"), "utf-8")) as {
      groups: { name: string; tiles: { symbol: string; volumeUsdH24: number }[] }[];
    };
    const all: { symbol: string; pos: PlacedBubble }[] = [];
    for (const g of map.groups) {
      const placed = packBubbles(g.tiles, PAD_RECTS[g.name]);
      assert.ok(placed, `${g.name} must fit`);
      g.tiles.forEach((t, i) => all.push({ symbol: t.symbol, pos: placed[i] }));
    }
    const overlaps = (
      a: { x: number; y: number; w: number; h: number },
      b: { x: number; y: number; w: number; h: number },
    ) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    for (const item of all) {
      const others = all.filter((x) => x !== item).map((x) => x.pos);
      const tip = placeTooltip(item.pos, others, { w: STAGE_W, h: STAGE_H });
      const rect = { x: tip.x, y: tip.y, w: TIP_W, h: TIP_H };
      for (const own of [logoRect(item.pos), labelRect(item.pos)]) {
        assert.ok(!overlaps(rect, own), `${item.symbol} tooltip covers its own logo/label`);
      }
    }
  });

  it("visibleGroups drops a group that cannot pack — no empty pad is ever drawn", () => {
    const huge = Array.from({ length: 20 }, (_, i) => ({ symbol: `H${i}`, volumeUsdH24: 20_000_000 }));
    const groups = [
      { name: "Dense", tiles: huge },
      { name: "OK", tiles: [{ symbol: "A", volumeUsdH24: 100_000 }, { symbol: "B", volumeUsdH24: 80_000 }] },
    ];
    const pads = layoutPads(groups.map((g) => g.name), STAGE_W, STAGE_H);
    const shown = visibleGroups(groups, pads);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].group.name, "OK");
    assert.equal(shown[0].placed.length, 2);
    // The kept groups still fill the stage when the layout is recomputed.
    const fresh = layoutPads(shown.map((s) => s.group.name), STAGE_W, STAGE_H);
    assert.equal(fresh.length, 1);
    assert.ok(fresh[0].x <= 12 && fresh[0].y <= 12);
    assert.ok(fresh[0].x + fresh[0].w >= STAGE_W - 12 && fresh[0].y + fresh[0].h >= STAGE_H - 12);
  });
});

describe("Onchain cap (top 8 by 24h volume + '+N more')", () => {
  const livePad = { x: 12, y: 332, w: 261.5, h: 308 }; // one cell of the 4x2 live grid
  const tiles12 = Array.from({ length: 12 }, (_, i) => ({
    symbol: `T${String(i + 1).padStart(2, "0")}`,
    volumeUsdH24: (12 - i) * 10_000, // T01 $120k down to T12 $10k
  }));

  it("keeps the top 8 by 24h volume and counts the rest", () => {
    assert.equal(MAX_PAD_BUBBLES, 8);
    const { tiles, more } = capGroupTiles(ONCHAIN_GROUP, tiles12);
    assert.equal(tiles.length, 8);
    assert.equal(more, 4);
    assert.deepEqual(
      tiles.map((t) => t.symbol),
      ["T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08"],
    );
  });

  it("leaves other groups and small groups unchanged", () => {
    const other = capGroupTiles("Solana Meme", tiles12);
    assert.equal(other.tiles.length, 12);
    assert.equal(other.more, 0);
    const small = capGroupTiles(ONCHAIN_GROUP, tiles12.slice(0, 8));
    assert.equal(small.tiles.length, 8);
    assert.equal(small.more, 0);
  });

  it("the capped pad packs with no overlap and no label outside the pad", () => {
    const shown = visibleGroups([{ name: ONCHAIN_GROUP, tiles: tiles12 }], [livePad]);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].tiles.length, 8);
    assert.equal(shown[0].more, 4);
    assert.equal(shown[0].placed.length, 8);
    noOverlaps(shown[0].placed.map((b) => ({ x: b.x, y: b.y, r: b.d / 2 })));
    for (const b of shown[0].placed) {
      const lab = labelRect(b);
      assert.ok(lab.x >= livePad.x - 1e-6 && lab.x + lab.w <= livePad.x + livePad.w + 1e-6, "label escapes horizontally");
      assert.ok(lab.y + lab.h <= livePad.y + livePad.h + 1e-6, "label escapes below the pad");
    }
    // Labels never overlap: every pair of footprints (disk + caption) keeps
    // the 10px gap — a caption below one bubble must clear the bubble
    // underneath it (this caught T07's caption landing on T01).
    const footprints = shown[0].placed.map((b) => ({
      x: b.x,
      y: b.y,
      r: b.d / 2,
      extraBottom: b.tiny ? CAPTION_PX : 0,
      extraSide: b.tiny ? (b.capHalf ?? 0) : 0,
    }));
    for (let i = 0; i < footprints.length; i++) {
      for (let j = i + 1; j < footprints.length; j++) {
        const g = footprintGap(footprints[i], footprints[j]);
        assert.ok(g >= BUBBLE_GAP_PX - 1e-6, `footprints ${i} and ${j} too close (gap=${g.toFixed(1)})`);
      }
    }
  });
});

describe("small bubbles never overlap big ones (live-scan review, 9 Dec)", () => {
  it("crowded live sector: 1 huge + 7 tiny in a small live pad, no overlap", () => {
    // A live scan packs many groups into small pads (layoutPads). The
    // sector that showed the overlap had one huge bubble and several small
    // ones; none of the small ones may sit on top of the big one.
    const names = ["Solana Meme", "AI", "DeFi", "RWA", "Onchain, unlisted", "Gaming", "DePIN", "Infra", "LST", "Meme 2", "AI 2", "DeFi 2"];
    const pads = layoutPads(names, STAGE_W, STAGE_H);
    const tiles = [
      { symbol: "BIG", volumeUsdH24: 2_000_000 },
      { symbol: "A", volumeUsdH24: 60_000 },
      { symbol: "B", volumeUsdH24: 55_000 },
      { symbol: "C", volumeUsdH24: 50_000 },
      { symbol: "D", volumeUsdH24: 45_000 },
      { symbol: "E", volumeUsdH24: 40_000 },
      { symbol: "F", volumeUsdH24: 35_000 },
      { symbol: "G", volumeUsdH24: 30_000 },
    ];
    for (const pad of pads) {
      const placed = packBubbles(tiles, pad);
      if (!placed) continue; // a pad too small to fit drops the group, never overlaps
      assert.equal(placed.length, tiles.length, "no bubble dropped on a packable pad");
      const footprints = placed.map((b) => ({
        x: b.x,
        y: b.y,
        r: b.d / 2,
        extraBottom: b.tiny ? CAPTION_PX : 0,
        extraSide: b.tiny ? (b.capHalf ?? 0) : 0,
      }));
      for (let i = 0; i < footprints.length; i++) {
        for (let j = i + 1; j < footprints.length; j++) {
          const g = footprintGap(footprints[i], footprints[j]);
          assert.ok(g >= BUBBLE_GAP_PX - 1e-6, `pad ${Math.round(pad.w)}x${Math.round(pad.h)}: footprints ${i} and ${j} too close (gap=${g.toFixed(1)})`);
        }
      }
      // The big bubble (largest diameter) is never covered by a small one.
      const big = placed.reduce((m, b) => (b.d > m.d ? b : m), placed[0]);
      for (const b of placed) {
        if (b === big) continue;
        const d = Math.hypot(b.x - big.x, b.y - big.y);
        assert.ok(d >= big.d / 2 + b.d / 2 - 1e-6, `small bubble overlaps the big one (d=${d.toFixed(1)})`);
      }
    }
  });

  it("separateOverlaps pushes a small bubble off a big one to a free corner", () => {
    const rect = { x: 0, y: 0, w: 300, h: 200 };
    const big = { x: 150, y: 100, r: 80, extraBottom: 0, extraSide: 0 };
    const small = { x: 150, y: 100, r: 15, extraBottom: 28, extraSide: 25 };
    assert.ok(footprintGap(big, small) < 0, "the fixture really overlaps");
    const out = separateOverlaps([big, small], rect);
    assert.equal(out.length, 2, "nothing is dropped");
    assert.equal(out[0].x, 150, "the big bubble stays put");
    assert.equal(out[0].y, 100);
    assert.ok(footprintGap(out[0], out[1]) >= BUBBLE_GAP_PX - 1e-6, "the small bubble no longer overlaps");
    // The small bubble went to a corner of the pad, not the middle.
    const inCorner =
      (out[1].x <= rect.x + 40 || out[1].x >= rect.x + rect.w - 40) &&
      (out[1].y <= rect.y + 40 || out[1].y >= rect.y + rect.h - 40);
    assert.ok(inCorner, `small bubble pushed to a corner, got (${out[1].x}, ${out[1].y})`);
  });

  it("freeCornerPos returns a corner that clears every other bubble", () => {
    const rect = { x: 0, y: 0, w: 300, h: 200 };
    const big = { x: 150, y: 100, r: 80, extraBottom: 0, extraSide: 0 };
    const small = { x: 150, y: 100, r: 15, extraBottom: 28, extraSide: 25 };
    const corner = freeCornerPos(small, [big], rect);
    assert.ok(corner, "a corner is free");
    assert.ok(footprintGap({ ...small, ...corner }, big) >= BUBBLE_GAP_PX - 1e-6, "the corner clears the big bubble");
  });

  it("sector title: full name in a title attribute, wraps to 2 lines at word boundaries, never ellipsis", () => {
    const html = readFileSync(resolve("apps", "web", "map.html"), "utf-8");
    assert.ok(html.includes("name.title = g.name"), "map.html sets the full name as a title attribute");
    assert.ok(html.includes("fitSectorTitle(name)"), "map.html shrinks the title font when it needs more than 2 lines");
    const css = readFileSync(resolve("apps", "web", "styles.css"), "utf-8");
    // The 2-line cap is max-height (2.5em at line-height 1.25), not
    // -webkit-line-clamp (which adds an ellipsis) and not a single-line
    // ellipsis truncation.
    assert.ok(css.includes("max-height:2.5em"), "sector name is capped at 2 lines");
    assert.ok(!css.includes("-webkit-line-clamp"), "no line-clamp: it would add an ellipsis");
    assert.ok(!/\.grp \.gl span:first-child\{[^}]*text-overflow:ellipsis/.test(css), "no ellipsis truncation");
    assert.ok(!/\.grp \.gl span:first-child\{[^}]*overflow-wrap:break-word/.test(css), "no break-word: a word must never split mid-word (no 'INFRASTRUCTU RE')");
  });
});
