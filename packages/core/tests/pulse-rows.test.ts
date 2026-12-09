// Tests for the Pulse top-5 dedupe (apps/web/pulse-rows.js).
// The top-5 showed "Jesus" 3 times: the scanner builds one pack per pool,
// so one token with 3 pools is 3 briefs. Pulse keeps one row per mint
// (the pool with the highest liquidity) and disambiguates two different
// mints that share a symbol with a short mint suffix.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { dedupePulseRows, dedupeByMint, briefLiquidity, mintSuffix, briefIndexForMint } from "../../../apps/web/pulse-rows.js";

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

describe("Pulse is today's top five: only briefs from the last 24h", () => {
  // A fixed "now" so the test does not depend on the clock.
  const now = Date.parse("2026-12-09T09:17:00+07:00"); // Dec 9, 02:17 UTC
  const recent = "2026-12-09T01:00:00Z"; // 08:00 WIB, 1h ago
  const old = "2026-12-07T08:02:00Z"; // Dec 7, 15:02 WIB — 42h ago

  it("a brief from two days ago is dropped, even when its |%| is the largest", () => {
    const rows = dedupePulseRows(
      [
        // Newest first, as /api/briefs returns them.
        brief({ mint: "JesusMintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", symbol: "Jesus", changePct: 2402.2, detectedAtUtc: recent, liquidity: { reserveUsd: 500_000, volumeUsdH24: 10_000 } }),
        brief({ mint: "JesusMintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", symbol: "Jesus", changePct: -26.8, detectedAtUtc: old, liquidity: { reserveUsd: 500_000, volumeUsdH24: 10_000 } }),
        brief({ mint: "BonkMintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", symbol: "BONK", changePct: -16.2, detectedAtUtc: recent }),
      ],
      5,
      { nowMs: now },
    );
    // The Dec 7 Jesus (-26.8%) is stale: Pulse shows only the Dec 9 Jesus
    // (+2402.2%), so Live and Pulse never disagree about Jesus.
    const jesus = rows.filter((r) => r.symbol === "Jesus");
    assert.equal(jesus.length, 1);
    assert.equal(jesus[0].changePct, 2402.2);
    assert.equal(jesus[0].detectedAtUtc, recent);
  });

  it("a brief exactly 24h old is kept; 24h + 1s is dropped", () => {
    const edge = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const justOver = new Date(now - 24 * 60 * 60 * 1000 - 1000).toISOString();
    const rows = dedupePulseRows(
      [
        brief({ mint: "EdgeMintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", symbol: "EDGE", changePct: 99, detectedAtUtc: edge }),
        brief({ mint: "OverMintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", symbol: "OVER", changePct: 98, detectedAtUtc: justOver }),
      ],
      5,
      { nowMs: now },
    );
    assert.deepEqual(rows.map((r) => r.symbol), ["EDGE"]);
  });

  it("a brief without a detection time is kept (it cannot be aged)", () => {
    const rows = dedupePulseRows(
      [brief({ mint: "NoTimeMintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", symbol: "NOTIME", changePct: 5 })],
      5,
      { nowMs: now },
    );
    assert.equal(rows.length, 1);
  });
});

describe("dedupeByMint (shared by Live and Pulse)", () => {
  it("one brief per mint, highest-liquidity pool wins, newest-first order kept", () => {
    const mintA = "7xKXaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const out = dedupeByMint([
      brief({ mint: mintA, symbol: "Jesus", changePct: 2402.2, detectedAtUtc: "2026-12-09T01:00:00Z", liquidity: { reserveUsd: 50_000, volumeUsdH24: 10_000 } }),
      brief({ mint: "BonkMintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", symbol: "BONK", changePct: -16.2, detectedAtUtc: "2026-12-09T00:30:00Z" }),
      brief({ mint: mintA, symbol: "Jesus", changePct: 1800.0, detectedAtUtc: "2026-12-08T08:02:00Z", liquidity: { reserveUsd: 500_000, volumeUsdH24: 20_000 } }),
    ]);
    assert.equal(out.length, 2, "one row per mint");
    // Jesus sits where its mint first appeared (newest first), but the
    // kept brief is the highest-liquidity pool (1800%, 500k reserve).
    assert.equal(out[0].symbol, "Jesus");
    assert.equal(out[0].changePct, 1800.0);
    assert.equal(out[1].symbol, "BONK");
  });

  it("Live and Pulse show the same brief for the same mint, so the % matches", () => {
    const input = [
      brief({ mint: "JesusMintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", symbol: "Jesus", changePct: 2402.2, detectedAtUtc: "2026-12-09T01:00:00Z", liquidity: { reserveUsd: 500_000, volumeUsdH24: 10_000 } }),
      brief({ mint: "JesusMintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", symbol: "Jesus", changePct: -26.8, detectedAtUtc: "2026-12-08T08:02:00Z", liquidity: { reserveUsd: 400_000, volumeUsdH24: 10_000 } }),
      brief({ mint: "BonkMintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", symbol: "BONK", changePct: -16.2, detectedAtUtc: "2026-12-09T00:30:00Z" }),
    ];
    const live = dedupeByMint(input);
    const pulse = dedupePulseRows(input, 5, { nowMs: Date.parse("2026-12-09T09:17:00+07:00") });
    const liveJesus = live.find((b) => b.symbol === "Jesus");
    const pulseJesus = pulse.find((b) => b.symbol === "Jesus");
    assert.equal(liveJesus?.changePct, pulseJesus?.changePct, "the same mint shows the same % in Live and Pulse");
    assert.equal(liveJesus?.changePct, 2402.2);
  });

  it("live.html?mint= selects that token's brief; no mint or unknown mint falls back to the top brief", () => {
    const feed = [
      brief({ mint: "TopMintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", symbol: "TOP" }),
      brief({ mint: "BitcatMintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", symbol: "BITCAT" }),
    ];
    assert.equal(briefIndexForMint(feed, "BitcatMintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"), 1);
    assert.equal(briefIndexForMint(feed, null), 0);
    assert.equal(briefIndexForMint(feed, "UnknownMintCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC"), 0);
  });
});
