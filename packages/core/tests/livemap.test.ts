// Tests for the live map groups (packages/core/src/livemap.ts).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildMapGroups } from "../src/livemap.js";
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

function packFor(mint: string): EvidencePack {
  return { event: { mint } } as unknown as EvidencePack;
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
    assert.equal(meme.tiles[0].logoUrl, "https://example.com/a.png");
    assert.equal(meme.tiles[1].symbol, "BBB");
    assert.equal(meme.tiles[1].hasPack, true);
    const defi = groups.find((g) => g.name === "DeFi")!;
    assert.equal(defi.sectorChange24h, -1.0);
    assert.equal(defi.tiles.length, 1);
    assert.equal(defi.tiles[0].label, "Sector rotation");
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
});
