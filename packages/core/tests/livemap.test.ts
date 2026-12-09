// Tests for the live map groups (packages/core/src/livemap.ts).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildMapGroups } from "../src/livemap.js";
import { computeCauseLabel } from "../src/index.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { EvidencePack } from "../src/index.js";
import type { MapCandidate } from "../src/live.js";

function candidate(over: Partial<MapCandidate> & { symbol: string }): MapCandidate {
  return {
    mint: `Mint${over.symbol}${"1".repeat(38)}`.slice(0, 44),
    changePct: 10,
    window: "1h",
    priceUsd: 0.01,
    volumeUsdH24: 100_000,
    logoUrl: null,
    categoryName: "Onchain, unlisted",
    label: "Unknown",
    hasPack: false,
    ...over,
  };
}

const pixelFixture = JSON.parse(readFileSync(resolve("fixtures/pixel.json"), "utf-8")) as EvidencePack;

/** A full pack (the PIXEL fixture) for a mint — computeCauseLabel needs the
 * whole pack (news, pools, liquidity, security), not just a mint. */
function packFor(mint: string, over: { triggerWindow?: string; detectedAtUtc?: string; logoUrl?: string } = {}): EvidencePack {
  const p = structuredClone(pixelFixture);
  p.event.mint = mint;
  if (over.triggerWindow) p.event.triggerWindow = over.triggerWindow as EvidencePack["event"]["triggerWindow"];
  if (over.detectedAtUtc) p.event.detectedAtUtc = over.detectedAtUtc;
  if (over.logoUrl) p.logoUrl = over.logoUrl;
  return p;
}

describe("buildMapGroups", () => {
  it("groups candidates by category; packed keep label + hasPack, unpacked go to Onchain, unlisted", () => {
    const aaa = candidate({ symbol: "AAA", changePct: 18, volumeUsdH24: 500_000, logoUrl: "https://example.com/a.png", categoryName: "Solana Meme", label: "New pool", hasPack: true });
    const bbb = candidate({ symbol: "BBB", changePct: -12, volumeUsdH24: 300_000, categoryName: "Solana Meme", label: "Whale-thin liquidity", hasPack: true });
    const ccc = candidate({ symbol: "CCC", changePct: 25, volumeUsdH24: 200_000, categoryName: "DeFi", label: "Sector rotation", hasPack: true });
    const ddd = candidate({ symbol: "DDD", changePct: 15, window: "6h", priceUsd: 0.001, volumeUsdH24: 80_000, categoryName: "Onchain, unlisted", label: "Unknown", hasPack: false });
    const groups = buildMapGroups(
      [aaa, bbb, ccc, ddd],
      [packFor(aaa.mint), packFor(bbb.mint), packFor(ccc.mint)],
      { "Solana Meme": 2.5, DeFi: -1.0 },
    );
    assert.equal(groups.length, 3);
    const meme = groups.find((g) => g.name === "Solana Meme")!;
    assert.equal(meme.sectorChange24h, 2.5);
    assert.equal(meme.tiles.length, 2);
    assert.equal(meme.tiles[0].symbol, "AAA");
    assert.equal(meme.tiles[0].label, "New pool");
    assert.equal(meme.tiles[0].hasPack, true);
    // The pack is authoritative for the logo (PIXEL fixture logo here).
    assert.equal(meme.tiles[0].logoUrl, packFor(aaa.mint).logoUrl);
    assert.equal(meme.tiles[1].symbol, "BBB");
    assert.equal(meme.tiles[1].label, computeCauseLabel(packFor(bbb.mint)));
    assert.equal(meme.tiles[1].hasPack, true);
    const defi = groups.find((g) => g.name === "DeFi")!;
    assert.equal(defi.sectorChange24h, -1.0);
    assert.equal(defi.tiles.length, 1);
    // The label comes from the pack (the PIXEL fixture: "New pool"), not the candidate row.
    assert.equal(defi.tiles[0].label, computeCauseLabel(packFor(ccc.mint)));
    assert.equal(defi.tiles[0].hasPack, true);
    const unlisted = groups.find((g) => g.name === "Onchain, unlisted")!;
    assert.equal(unlisted.sectorChange24h, null);
    assert.equal(unlisted.tiles.length, 1);
    assert.equal(unlisted.tiles[0].symbol, "DDD");
    assert.equal(unlisted.tiles[0].label, "Unknown");
    assert.equal(unlisted.tiles[0].hasPack, false);
    assert.equal(unlisted.tiles[0].window, "6h");
  });

  it("groups with no tiles are omitted", () => {
    assert.deepEqual(buildMapGroups([], [], {}), []);
  });

  it("a tile whose mint has a pack only on disk (not in the latest scan) gets hasPack, the pack's label/window/logo, and its mint", () => {
    // The latest scan built no packs (dedup), so the candidate row says
    // hasPack false / Unknown — but an earlier scan wrote a brief for it.
    const bitcat = candidate({ symbol: "BITCAT", label: "Unknown", hasPack: false, window: "1h", logoUrl: null });
    const other = candidate({ symbol: "NOPE", label: "Unknown", hasPack: false });
    const diskPack = packFor(bitcat.mint, { triggerWindow: "6h", detectedAtUtc: "2026-12-09T04:00:00Z", logoUrl: "https://example.com/bitcat.png" });
    const groups = buildMapGroups([bitcat, other], [diskPack], {});
    const tiles = groups.flatMap((g) => g.tiles);
    const t = tiles.find((x) => x.symbol === "BITCAT")!;
    assert.equal(t.hasPack, true);
    assert.equal(t.mint, bitcat.mint);
    assert.equal(t.label, computeCauseLabel(diskPack));
    assert.equal(t.window, "6h");
    assert.equal(t.logoUrl, "https://example.com/bitcat.png");
    const n = tiles.find((x) => x.symbol === "NOPE")!;
    assert.equal(n.hasPack, false);
    assert.equal(n.label, "Unknown");
    assert.equal(n.mint, other.mint);
  });

  it("with several packs for one mint, the newest pack wins regardless of input order", () => {
    const c = candidate({ symbol: "DUP" });
    const older = packFor(c.mint, { triggerWindow: "24h", detectedAtUtc: "2026-12-08T00:00:00Z", logoUrl: "old" });
    const newer = packFor(c.mint, { triggerWindow: "1h", detectedAtUtc: "2026-12-09T00:00:00Z", logoUrl: "new" });
    for (const packs of [[older, newer], [newer, older]]) {
      const t = buildMapGroups([c], packs, {})[0].tiles[0];
      assert.equal(t.window, "1h");
      assert.equal(t.logoUrl, "new");
    }
  });
});
