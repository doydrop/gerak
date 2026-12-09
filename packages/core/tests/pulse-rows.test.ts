// Tests for the Pulse top-5 dedupe (apps/web/pulse-rows.js).
// The top-5 showed "Jesus" 3 times: the scanner builds one pack per pool,
// so one token with 3 pools is 3 briefs. Pulse keeps one row per mint
// (the pool with the highest liquidity) and disambiguates two different
// mints that share a symbol with a short mint suffix.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { dedupePulseRows, briefLiquidity, mintSuffix } from "../../../apps/web/pulse-rows.js";

function brief(over: Record<string, unknown>) {
  return {
    mint: "MintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    symbol: "AAA",
    changePct: 10,
    window: "1h",
    label: "Unknown",
    liquidity: { reserveUsd: 100_000, volumeUsdH24: 50_000 },
    bullets: [],
    priceLine: "",
    ...over,
  };
}

describe("dedupePulseRows", () => {
  it("3 pools for one mint collapse to the highest-liquidity pool", () => {
    const mintA = "7xKXaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const rows = dedupePulseRows([
      brief({ mint: mintA, symbol: "Jesus", changePct: 2402.2, liquidity: { reserveUsd: 50_000, volumeUsdH24: 10_000 } }),
      brief({ mint: mintA, symbol: "Jesus", changePct: 1800.0, liquidity: { reserveUsd: 500_000, volumeUsdH24: 20_000 } }),
      brief({ mint: mintA, symbol: "Jesus", changePct: 900.0, liquidity: { reserveUsd: 100_000, volumeUsdH24: 30_000 } }),
      brief({ mint: "BonkMintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", symbol: "BONK", changePct: -16.2 }),
    ]);
    const jesus = rows.filter((r) => r.symbol === "Jesus");
    assert.equal(jesus.length, 1, "one row for the mint, not three");
    assert.equal(jesus[0].changePct, 1800.0, "the highest-liquidity pool wins (500k reserve)");
    assert.equal(jesus[0].displaySymbol, "Jesus", "no suffix when the symbol is not shared");
  });

  it("2 mints sharing a symbol both appear, each with a short mint suffix", () => {
    const mintA = "7xKXaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const mintB = "9mQwbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const rows = dedupePulseRows([
      brief({ mint: mintA, symbol: "Jesus", changePct: 2402.2, liquidity: { reserveUsd: 500_000, volumeUsdH24: 10_000 } }),
      brief({ mint: mintB, symbol: "Jesus", changePct: 50.0, liquidity: { reserveUsd: 200_000, volumeUsdH24: 10_000 } }),
      brief({ mint: "BonkMintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", symbol: "BONK", changePct: -16.2 }),
    ]);
    const jesus = rows.filter((r) => r.symbol === "Jesus");
    assert.equal(jesus.length, 2, "two different mints are two rows");
    assert.deepEqual(
      jesus.map((r) => r.displaySymbol).sort(),
      ["Jesus · 7xKX…", "Jesus · 9mQw…"],
      "each gets its mint's first 4 chars",
    );
    const bonk = rows.find((r) => r.symbol === "BONK");
    assert.equal(bonk?.displaySymbol, "BONK", "an unshared symbol has no suffix");
  });

  it("full fixture: 3 pools for one mint + 2 mints sharing a symbol -> at most one row per mint, top 5 by |%|", () => {
    const mintA = "7xKXaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const mintB = "9mQwbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const rows = dedupePulseRows([
      brief({ mint: mintA, symbol: "Jesus", changePct: 2402.2, liquidity: { reserveUsd: 50_000, volumeUsdH24: 10_000 } }),
      brief({ mint: mintA, symbol: "Jesus", changePct: 1800.0, liquidity: { reserveUsd: 500_000, volumeUsdH24: 20_000 } }),
      brief({ mint: mintA, symbol: "Jesus", changePct: 900.0, liquidity: { reserveUsd: 100_000, volumeUsdH24: 30_000 } }),
      brief({ mint: mintB, symbol: "Jesus", changePct: 50.0, liquidity: { reserveUsd: 200_000, volumeUsdH24: 10_000 } }),
      brief({ mint: "BonkMintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", symbol: "BONK", changePct: -16.2 }),
      brief({ mint: "PixelMintCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC", symbol: "PIXEL", changePct: 18.4 }),
      brief({ mint: "OrbitMintDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD", symbol: "ORBIT", changePct: 22.0 }),
      brief({ mint: "RenderMintEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE", symbol: "RENDER", changePct: 3.8 }),
    ]);
    assert.equal(rows.length, 5, "top 5");
    const mints = rows.map((r) => r.mint);
    assert.equal(new Set(mints).size, mints.length, "no mint twice");
    assert.deepEqual(
      rows.map((r) => r.displaySymbol),
      ["Jesus · 7xKX…", "Jesus · 9mQw…", "ORBIT", "PIXEL", "BONK"],
      "sorted by |%| desc; the two Jesus mints are told apart",
    );
    // The 1800% pool (500k reserve) is the Jesus row, not the 2402% pool (50k).
    assert.equal(rows[0].changePct, 1800.0);
  });

  it("briefLiquidity prefers the reserve, falls back to 24h volume", () => {
    assert.equal(briefLiquidity({ liquidity: { reserveUsd: 500_000, volumeUsdH24: 1 } }), 500_000);
    assert.equal(briefLiquidity({ liquidity: { volumeUsdH24: 42_000 } }), 42_000);
    assert.equal(briefLiquidity({ liquidity: {} }), 0);
    assert.equal(mintSuffix("7xKXabc"), "7xKX…");
  });

  it("does not mutate the input briefs", () => {
    const input = [
      brief({ mint: "7xKXaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", symbol: "Jesus", changePct: 10 }),
      brief({ mint: "7xKXaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", symbol: "Jesus", changePct: 20 }),
    ];
    dedupePulseRows(input);
    assert.equal(input.length, 2);
    assert.equal("displaySymbol" in input[0], false);
  });
});
