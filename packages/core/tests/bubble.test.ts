// Tests for the v7 bubble map (apps/web/bubble.js + map.html + map fixture).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  packCircles,
  packBubbles,
  diameterFor,
  fillAlpha,
  bubbleColors,
  logoSizeFor,
  metaFontFor,
  chipClassFor,
  fmtUsd,
  fmtPrice,
  padRect,
  PAD_RECTS,
  TINY_MAX_D,
  type PlacedCircle,
  type PadRect,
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
    const rect = { x: 0, y: 0, w: 200, h: 100 };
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
    assert.equal(bySym.BONK.label, "Sector rotation");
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
    assert.ok(html.includes("GERAK v7 mockup"), "footer says v7");
    assert.ok(html.includes("Bubble <strong>size</strong>"), "legend talks about bubbles");
  });
});
