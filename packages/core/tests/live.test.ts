// GERAK core — milestone 2 unit tests.
// Run: pnpm test  (tsx --test). No network, no key, no live calls.
// Fixtures are read from ../../fixtures (repo root).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import {
  passesLiquidityFloor,
  triggerWindow,
  computeCauseLabel,
  computeConfidence,
  renderBriefTemplate,
  numberGuard,
  loadPack,
  fmtUsd,
  fmtPrice,
  type EvidencePack,
} from "../src/index.js";
import {
  buildPack,
  isDueForRebrief,
  runLiveScan,
  SkipCandidate,
  isoWib,
  type Candidate,
} from "../src/live.js";
import { CgClient, type CgClientLike } from "../src/coingecko.js";

// ---------------------------------------------------------------- helpers

function basePack(): EvidencePack {
  return {
    fixture: true,
    event: {
      mint: "Mint1111111111111111111111111111111111111111",
      symbol: "TEST",
      name: "Test Token",
      triggerWindow: "1h",
      triggerThresholdPct: 10,
      triggerChangePct: 5,
      detectedAtWib: "2026-12-04T18:00:00+07:00",
      detectedAtUtc: "2026-12-04T11:00:00Z",
      priceUsd: 0.01,
      changesPct: { m5: 0.5, h1: 5, h6: 8, h24: 12 },
      pair: "TEST/SOL",
      dex: "Raydium",
      topPoolAddress: "Pool1111111111111111111111111111111111111111",
    },
    liquidity: {
      reserveUsd: 100_000,
      volumeUsdH24: 500_000,
      volumeUsdH1: 50_000,
      txnsH1: { buys: 100, sells: 80 },
    },
    security: {
      gtScore: 70,
      mintAuthority: "revoked",
      freezeAuthority: "revoked",
      isHoneypot: false,
      holders: { count: 5_000, top10Pct: 20 },
      devHoldingPct: 2,
    },
    categoryCg: null,
    categoryGt: ["meme"],
    newPools: [],
    insights: [],
    news: [],
    logoUrl: null,
    sources: [{ n: 1, method: "GET", path: "/ping", fetchedAtWib: "2026-12-04T18:00:00+07:00" }],
  };
}

const NOW = new Date("2026-12-04T11:00:00Z");

// ---------------------------------------------------------------- floor

describe("liquidity floor", () => {
  it("passes a pack above both floors", () => {
    assert.deepEqual(passesLiquidityFloor(basePack()), { pass: true, reasons: [] });
  });

  it("fails when reserve is below $30k", () => {
    const p = basePack();
    p.liquidity.reserveUsd = 29_999;
    const r = passesLiquidityFloor(p);
    assert.equal(r.pass, false);
    assert.match(r.reasons.join(" "), /reserve/i);
  });

  it("fails when 24h volume is below $20k", () => {
    const p = basePack();
    p.liquidity.volumeUsdH24 = 19_999;
    const r = passesLiquidityFloor(p);
    assert.equal(r.pass, false);
    assert.match(r.reasons.join(" "), /volume/i);
  });

  it("fails for a honeypot", () => {
    const p = basePack();
    p.security.isHoneypot = true;
    const r = passesLiquidityFloor(p);
    assert.equal(r.pass, false);
    assert.match(r.reasons.join(" "), /honeypot/i);
  });

  it("passes exactly at the floor", () => {
    const p = basePack();
    p.liquidity.reserveUsd = 30_000;
    p.liquidity.volumeUsdH24 = 20_000;
    assert.equal(passesLiquidityFloor(p).pass, true);
  });
});

// ------------------------------------------------------------- size trigger

describe("triggerWindow (size rule)", () => {
  it("fires 1h at +12% (>= 10%)", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 12, h6: 8, h24: 9 };
    assert.equal(triggerWindow(p), "1h");
  });

  it("does not fire 1h at +9.9%", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 9.9, h6: 8, h24: 9 };
    assert.equal(triggerWindow(p), null);
  });

  it("fires 6h at -16% when 1h is too small", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 5, h6: -16, h24: 9 };
    assert.equal(triggerWindow(p), "6h");
  });

  it("fires 24h at +20% (boundary, inclusive)", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 5, h6: 8, h24: 20 };
    assert.equal(triggerWindow(p), "24h");
  });

  it("prefers 1h over 6h over 24h", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 11, h6: 20, h24: 30 };
    assert.equal(triggerWindow(p), "1h");
  });
});

// ------------------------------------------------------------------ dedup

describe("dedup / rebrief", () => {
  const state = (minutesAgo: number, priceUsd: number) => ({
    "Mint1111111111111111111111111111111111111111": {
      lastBriefedAtIso: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
      lastBriefedPriceUsd: priceUsd,
    },
  });

  it("first brief is always due", () => {
    assert.equal(isDueForRebrief({}, "Mint1111111111111111111111111111111111111111", 0.01, NOW).due, true);
  });

  it("within 60 min and moved <20% -> not due", () => {
    const r = isDueForRebrief(state(30, 0.01), "Mint1111111111111111111111111111111111111111", 0.0102, NOW);
    assert.equal(r.due, false);
    assert.match(r.reason, /30m ago, moved only 2\.0%/);
  });

  it("within 60 min but moved >=20% -> due (re-move)", () => {
    const r = isDueForRebrief(state(30, 0.01), "Mint1111111111111111111111111111111111111111", 0.0122, NOW);
    assert.equal(r.due, true);
    assert.match(r.reason, /moved 22\.0%/);
  });

  it("older than 60 min -> due (70m)", () => {
    assert.equal(isDueForRebrief(state(70, 0.01), "Mint1111111111111111111111111111111111111111", 0.0102, NOW).due, true);
  });

  it("boundary 60m -> due", () => {
    assert.equal(isDueForRebrief(state(60, 0.01), "Mint1111111111111111111111111111111111111111", 0.0102, NOW).due, true);
  });
});

// ------------------------------------------------------------ cause labels

describe("computeCauseLabel", () => {
  it("News wins when an insight/news item is within 48h", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 12, h6: 8, h24: 9 };
    p.insights = [{ title: "Test token surges after listing", postedAtWib: "2026-12-04T17:00:00+07:00" }];
    assert.equal(computeCauseLabel(p), "News");
  });

  it("Sector rotation when the category moves the same way (>= 3%)", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 12, h6: 8, h24: 9 };
    p.categoryCg = { id: "solana-meme", name: "Solana Meme", marketCapChange24h: 3.0 };
    assert.equal(computeCauseLabel(p), "Sector rotation");
  });

  it("not sector rotation when the category moves only 2.1% (below the 3% bar)", () => {
    // The BONK fixture case: Solana Meme -2.1% (24h) with a -16.2% move.
    const p = basePack();
    p.event.triggerChangePct = -16.2;
    p.event.changesPct = { m5: -0.8, h1: -4.3, h6: -16.2, h24: -9.8 };
    p.categoryCg = { id: "solana-meme", name: "Solana Meme", marketCapChange24h: -2.1 };
    assert.equal(computeCauseLabel(p), "Unknown");
  });

  it("not sector rotation when the category moves the opposite way", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 12, h6: 8, h24: 9 };
    p.categoryCg = { id: "solana-meme", name: "Solana Meme", marketCapChange24h: -3.0 };
    assert.equal(computeCauseLabel(p), "Unknown");
  });

  it("New pool when a pool opened < 48h ago", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 12, h6: 8, h24: 9 };
    p.newPools = [{
      poolAddress: "Pool2222222222222222222222222222222222222222",
      dex: "Raydium",
      pair: "TEST/SOL",
      reserveUsd: 84_000,
      createdAtWib: "2026-12-04T12:00:00+07:00",
      ageHours: 6,
    }];
    assert.equal(computeCauseLabel(p), "New pool");
  });

  it("Whale-thin liquidity when reserve < $80k", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 12, h6: 8, h24: 9 };
    p.liquidity.reserveUsd = 50_000;
    assert.equal(computeCauseLabel(p), "Whale-thin liquidity");
  });

  it("Unknown when nothing explains the move", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 12, h6: 8, h24: 9 };
    assert.equal(computeCauseLabel(p), "Unknown");
  });
});

// -------------------------------------------------------------- confidence

describe("computeConfidence", () => {
  it("High: news + category moving the same way", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 12, h6: 8, h24: 9 };
    p.insights = [{ title: "Test token surges", postedAtWib: "2026-12-04T17:00:00+07:00" }];
    p.categoryCg = { id: "solana-meme", name: "Solana Meme", marketCapChange24h: 3.0 };
    assert.equal(computeConfidence(p), "High");
  });

  it("Medium: flow only", () => {
    assert.equal(computeConfidence(basePack()), "Medium");
  });

  it("Low: no flow, no category, no new pool", () => {
    const p = basePack();
    p.liquidity.volumeUsdH1 = undefined;
    p.liquidity.txnsH1 = undefined;
    assert.equal(computeConfidence(p), "Low");
  });
});

// ------------------------------------------------------------- number guard

describe("numberGuard", () => {
  const pixel = loadPack(resolve(process.cwd(), "fixtures/pixel.json"));

  it("accepts the template writer's own draft (xDraft + bullets + price line)", () => {
    const b = renderBriefTemplate(pixel);
    assert.deepEqual(numberGuard(b.xDraft, pixel), { ok: true, bad: [] });
    assert.deepEqual(numberGuard(b.bullets.join(" "), pixel), { ok: true, bad: [] });
    assert.deepEqual(numberGuard(b.priceLine, pixel), { ok: true, bad: [] });
  });

  it("rejects a fabricated +99.9%", () => {
    const r = numberGuard("PIXEL +99.9% (1h) on Solana. Price $0.01, 24h vol $500k.", pixel);
    assert.equal(r.ok, false);
    assert.ok(r.bad.some((x) => x.includes("99.9")));
  });

  it("rejects a number only 0.6pp off the real move (tolerance is 0.05pp)", () => {
    const r = numberGuard("PIXEL +19.0% (1h) on Solana.", pixel);
    assert.equal(r.ok, false);
    assert.ok(r.bad.some((x) => x.includes("19.0")));
  });

  it("ignores window labels (1h/24h) and footnote citations [1]", () => {
    const r = numberGuard("TEST +5.0% (1h) on Solana [1]. 24h vol $500k.", basePack());
    assert.deepEqual(r, { ok: true, bad: [] });
  });
});

// ------------------------------------------------------- client: 429 + key

describe("CgClient (local fake server, no real network)", () => {
  const DUMMY_KEY = "SECRET-KEY-123";

  it("retries a 429 once (Retry-After) and succeeds", async () => {
    let calls = 0;
    const server = createServer((_req, res) => {
      calls++;
      if (calls === 1) {
        res.writeHead(429, { "retry-after": "0", "content-type": "application/json" });
        res.end(JSON.stringify({ status: { error_message: "rate limited" } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ gecko_says: "(V3) To the Moon!" }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      const client = new CgClient({
        apiKey: DUMMY_KEY,
        baseUrl: `http://127.0.0.1:${port}`,
        gapMs: 0,
        maxRetries: 3,
      });
      assert.equal(await client.ping(), true);
      assert.equal(calls, 2);
      assert.equal(client.liveCalls, 2);
    } finally {
      server.close();
    }
  });

  it("never includes the key in a thrown error", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: { error_message: "boom" } }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      const client = new CgClient({
        apiKey: DUMMY_KEY,
        baseUrl: `http://127.0.0.1:${port}`,
        gapMs: 0,
        maxRetries: 0,
      });
      await assert.rejects(
        () => client.ping(),
        (err: Error) => {
          assert.ok(!err.message.includes(DUMMY_KEY), "error must not contain the key");
          assert.match(err.message, /500/);
          return true;
        },
      );
    } finally {
      server.close();
    }
  });
});

// --------------------------------------------------- buildPack (stub client)

const MINT = "PiXeL7kQ2mW8rT5vN3sD9hJ4fG6bV8nM1cX3zA5qE";
const POOL_ADDR = "Pool1111111111111111111111111111111111111111";

/** One raw GeckoTerminal pool, reused as the discovery new-pools list too. */
const rawPool = {
  id: `solana_${POOL_ADDR}`,
  type: "pool",
  attributes: {
    address: POOL_ADDR,
    name: "PIXEL / SOL",
    pool_created_at: "2026-12-04T04:00:00Z",
    reserve_in_usd: "84000",
    price_change_percentage: { m5: "2.1", h1: "18.4", h6: "24.6", h24: "31.2" },
    volume_usd: { h24: "860000", h1: "210000" },
    transactions: { h1: { buys: 142, sells: 61 } },
  },
  relationships: {
    base_token: { data: { id: `solana_${MINT}`, type: "token" } },
    quote_token: { data: { id: "solana_So11111111111111111111111111111111111111112", type: "token" } },
    dex: { data: { id: "raydium", type: "dex" } },
  },
};

function stubClient(overrides: { honeypot?: boolean; noCoinId?: boolean; priceMismatch?: boolean } = {}): CgClientLike {
  const get = async <T>(path: string): Promise<T> => {
    if (path === `/onchain/networks/solana/tokens/${MINT}`) {
      return {
        data: {
          id: `solana_${MINT}`,
          type: "token",
          attributes: {
            address: MINT,
            name: "Pixel",
            symbol: "PIXEL",
            price_usd: "0.00412",
            fdv_usd: "4120000",
            market_cap_usd: "3800000",
            total_reserve_in_usd: "84000",
            volume_usd: { h24: "860000" },
            coingecko_coin_id: overrides.noCoinId ? null : "pixel",
            last_trade_timestamp: "1790730160",
          },
          relationships: { top_pools: { data: [{ id: rawPool.id }] } },
        },
        included: [rawPool],
      } as T;
    }
    if (path === `/onchain/networks/solana/tokens/${MINT}/info`) {
      return {
        data: {
          id: `solana_${MINT}`,
          type: "token_info",
          attributes: {
            name: "Pixel",
            symbol: "PIXEL",
            gt_score: 68,
            gt_verified: false,
            image_url: "https://example.com/gt/pixel.png",
            categories: ["Pump Fun"],
            gt_category_ids: ["pump-fun"],
            holders: { count: 12480, distribution_percentage: { top_10: "41.2", "11_20": "12.1", "21_40": "9.3", rest: "37.4" } },
            mint_authority: "no",
            freeze_authority: "no",
            is_honeypot: overrides.honeypot ?? false,
            is_nsfw: false,
            developer_holding_percentage: "0.4",
          },
        },
      } as T;
    }
    if (path === `/onchain/networks/solana/tokens/${MINT}/pools`) {
      return { data: [rawPool], included: [{ id: `solana_${MINT}`, attributes: { coingecko_coin_id: "pixel" } }] } as T;
    }
    if (path === "/coins/categories") {
      return [{ id: "solana-meme", name: "Solana Meme", market_cap_change_24h: -2.1 }] as T;
    }
    if (path === "/coins/pixel") {
      return { id: "pixel", categories: ["Solana Meme"], platforms: { solana: MINT }, image: { thumb: "https://example.com/cg/pixel-thumb.png", small: "https://example.com/cg/pixel-small.png", large: "https://example.com/cg/pixel-large.png" } } as T;
    }
    if (path === "/insights" || path === "/news") return [] as T;
    if (path === `/onchain/simple/networks/solana/token_price/${MINT}`) {
      return {
        data: {
          attributes: {
            token_prices: { [MINT]: overrides.priceMismatch ? "0.00450" : "0.00412" },
            h24_price_change_percentage: { [MINT]: "31.2" },
          },
        },
      } as T;
    }
    throw new Error(`stub: unexpected path ${path}`);
  };
  return {
    liveCalls: 0,
    get,
    ping: async () => true,
    key: async () => ({ plan: "Analyst" }),
  };
}

const hint: Partial<Candidate> = {
  mint: MINT,
  symbol: "PIXEL",
  name: "Pixel",
  dex: "raydium",
  pair: "PIXEL / SOL",
  poolAddress: POOL_ADDR,
  priceUsd: 0.00412,
  changesPct: { h1: 18.4, h6: 24.6, h24: 31.2 },
  reserveUsd: 84_000,
  volumeUsdH24: 860_000,
  poolCreatedAt: "2026-12-04T04:00:00Z",
  source: "new",
};

describe("buildPack (stub client)", () => {
  it("maps token data + info + pools into a pack with 8 sources", async () => {
    const pack = await buildPack(stubClient(), MINT, hint, { now: NOW, newPoolsRaw: [rawPool] });
    assert.equal(pack.event.symbol, "PIXEL");
    assert.equal(pack.event.triggerWindow, "1h");
    assert.equal(pack.event.triggerChangePct, 18.4);
    assert.equal(pack.liquidity.reserveUsd, 84_000);
    assert.equal(pack.liquidity.txnsH1?.buys, 142);
    assert.equal(pack.security.gtScore, 68);
    assert.equal(pack.security.holders?.top10Pct, 41.2);
    assert.equal(pack.security.mintAuthority, "revoked");
    assert.equal(pack.categoryCg?.name, "Solana Meme");
    assert.equal(pack.newPools.length, 1);
    assert.equal(pack.newPools[0]?.ageHours, 7);
    assert.equal(pack.sources.length, 8);
    assert.ok(pack.sources.every((s) => s.n > 0 && s.method === "GET" && s.path.length > 0));
    // Empty insights/news are recorded, not invented.
    assert.deepEqual(pack.insights, []);
    assert.deepEqual(pack.news, []);
    const notes = pack.sources.map((s) => s.note ?? "");
    assert.ok(notes.some((n) => n === "empty in range"), "insights/news empty note expected");
    // Label: category moves the opposite way, but a new pool opened < 48h ago.
    assert.equal(computeCauseLabel(pack), "New pool");
    assert.equal(computeConfidence(pack), "Medium");
  });

  it("skips a honeypot with SkipCandidate", async () => {
    await assert.rejects(
      () => buildPack(stubClient({ honeypot: true }), MINT, hint, { now: NOW, newPoolsRaw: [rawPool] }),
      (err: unknown) => err instanceof SkipCandidate && /honeypot/i.test(err.message),
    );
  });

  it("stores timestamps in parseable ISO +07:00 format (News label can fire)", () => {
    const iso = isoWib(NOW);
    assert.match(iso, /\+07:00$/);
    assert.ok(!Number.isNaN(new Date(iso).getTime()));
    const p = basePack();
    p.insights = [{ title: "Test token surges", postedAtWib: iso }];
    p.event.detectedAtWib = iso;
    assert.equal(computeCauseLabel(p), "News");
  });
});

// ------------------------------------------------- writer citations (regression)
// Live run 4 Dec 2026: the writer printed [4][5] and [6] on an unlisted-token
// pack whose sources[] only had [1]-[4] — dangling citations. Citations must
// be looked up from the pack's own sources, never hardcoded.

function liveStylePack(): EvidencePack {
  const p = basePack();
  p.fixture = false;
  p.event.symbol = "JESUS";
  p.event.triggerChangePct = 2402.2;
  p.event.changesPct = { h1: 2402.2, h24: 3100 };
  p.liquidity = { reserveUsd: 45_000, volumeUsdH24: 729_000, volumeUsdH1: 120_000, txnsH1: { buys: 90, sells: 40 } };
  p.security.holders = { count: 1200, top10Pct: 29.2 };
  p.categoryCg = null;
  p.sources = [
    { n: 1, method: "GET", path: "/onchain/networks/solana/tokens/4nudep46jxo3zfFX17dtVGDSrw2PGGHuVioxXLbypump?include=top_pools", fetchedAtWib: "2026-12-04T13:40:39+07:00" },
    { n: 2, method: "GET", path: "/onchain/networks/solana/tokens/4nudep46jxo3zfFX17dtVGDSrw2PGGHuVioxXLbypump/info", fetchedAtWib: "2026-12-04T13:40:39+07:00" },
    { n: 3, method: "GET", path: "/onchain/networks/solana/tokens/4nudep46jxo3zfFX17dtVGDSrw2PGGHuVioxXLbypump/pools", fetchedAtWib: "2026-12-04T13:40:40+07:00" },
    { n: 4, method: "GET", path: "/onchain/simple/networks/solana/token_price/4nudep46jxo3zfFX17dtVGDSrw2PGGHuVioxXLbypump?include_24hr_price_change=true", fetchedAtWib: "2026-12-04T13:40:53+07:00" },
  ];
  return p;
}

function citedNumbers(text: string): number[] {
  return [...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
}

describe("writer citations", () => {
  it("every [n] in a live-style unlisted brief exists in sources[]", () => {
    const b = renderBriefTemplate(liveStylePack());
    const known = new Set(b.sources.map((s) => s.n));
    const text = [b.priceLine, ...b.bullets].join("\n");
    const cited = citedNumbers(text);
    assert.ok(cited.length > 0, "brief should cite sources");
    for (const n of cited) assert.ok(known.has(n), `[${n}] is cited but not in sources[]`);
  });

  it("unlisted token: insights/news cites the info call, not the price call", () => {
    const b = renderBriefTemplate(liveStylePack());
    const insights = b.bullets.find((l) => l.startsWith("Insights / news")) ?? "";
    assert.match(insights, /\(no CoinGecko listing\)/);
    assert.ok(insights.includes("[2]"), "should cite the info call [2]");
    assert.ok(!insights.includes("[4]"), "must not cite token_price [4] as insights");
    assert.ok(!insights.includes("[5]"), "must not cite a missing [5]");
    const safety = b.bullets.find((l) => l.startsWith("Safety")) ?? "";
    assert.ok(safety.includes("[2]"), "safety facts come from the info call");
    assert.ok(!safety.includes("[6]"), "must not cite a missing [6]");
  });

  it("whale-thin label states which trigger fired", () => {
    const b = renderBriefTemplate(liveStylePack());
    assert.equal(b.label, "Whale-thin liquidity");
    const safety = b.bullets.find((l) => l.startsWith("Safety")) ?? "";
    assert.match(safety, /Thin liquidity: reserve \$45k\./);
    assert.equal(numberGuard(b.bullets.join("\n"), liveStylePack()).ok, true);
  });

  it("fixture briefs keep their original citations [1][2][3][4][5][6]", () => {
    const pack = loadPack(resolve("fixtures", "pixel.json"));
    const b = renderBriefTemplate(pack);
    const text = [b.priceLine, ...b.bullets].join("\n");
    assert.ok(b.priceLine.includes("[1]"));
    assert.ok(text.includes("[2]") && text.includes("[3]"));
    assert.ok(text.includes("[4][5]"), "insights/news keeps [4][5] on fixtures");
    assert.ok(text.includes("[6]"), "safety keeps [6] on fixtures");
    assert.equal(numberGuard(text, pack).ok, true);
  });
});

// ------------------------------------------------- writer whale-thin wording
// Holder concentration is NOT liquidity: a top-10 trigger is worded as
// concentration, never as thin liquidity. "Thin liquidity" is reserved for
// a low reserve (or a one-sided flow that exceeds it).

describe("writer whale-thin wording", () => {
  it("top-10 trigger -> 'Holder concentration', never 'Thin liquidity'", () => {
    const p = basePack();
    p.liquidity.reserveUsd = 100_000; // above the $80k thin-reserve line
    p.liquidity.volumeUsdH1 = 50_000; // below the one-sided-flow line
    p.security.holders = { count: 5_000, top10Pct: 87.1 };
    const b = renderBriefTemplate(p);
    assert.equal(b.label, "Whale-thin liquidity");
    const safety = b.bullets.find((l) => l.startsWith("Safety")) ?? "";
    assert.match(safety, /Holder concentration: top-10 holders 87\.1%\./);
    assert.ok(!safety.includes("Thin liquidity"), "concentration must not be called liquidity");
    assert.equal(numberGuard(b.bullets.join("\n"), p).ok, true);
  });

  it("low-reserve trigger -> 'Thin liquidity: reserve'", () => {
    const p = basePack();
    p.liquidity.reserveUsd = 42_900;
    p.security.holders = { count: 5_000, top10Pct: 20 };
    const b = renderBriefTemplate(p);
    assert.equal(b.label, "Whale-thin liquidity");
    const safety = b.bullets.find((l) => l.startsWith("Safety")) ?? "";
    assert.match(safety, /Thin liquidity: reserve \$42\.9k\./);
    assert.ok(!safety.includes("Holder concentration"));
    assert.equal(numberGuard(b.bullets.join("\n"), p).ok, true);
  });
});

// ------------------------------------------------------- number formatting

describe("number formatting", () => {
  it("fmtUsd: $3.95k / $2.1M / $729k / $45k / $225.66", () => {
    assert.equal(fmtUsd(3950.2388873152), "$3.95k");
    assert.equal(fmtUsd(2_100_000), "$2.1M");
    assert.equal(fmtUsd(729_000), "$729k");
    assert.equal(fmtUsd(45_000), "$45k");
    assert.equal(fmtUsd(225.658), "$225.66");
    assert.equal(fmtUsd(30_000), "$30k");
    assert.equal(fmtUsd(20_000), "$20k");
    assert.equal(fmtUsd(500), "$500");
  });

  it("fmtPrice: 4 significant digits, trailing zeros trimmed", () => {
    assert.equal(fmtPrice(0.0003782524042), "$0.0003783");
    assert.equal(fmtPrice(0.001815114122), "$0.001815");
    assert.equal(fmtPrice(0.071), "$0.071");
    assert.equal(fmtPrice(0.00412), "$0.00412");
    assert.equal(fmtPrice(0), "$0");
  });

  it("floor reasons are formatted, not raw floats", () => {
    const p = basePack();
    p.liquidity.reserveUsd = 225.658;
    p.liquidity.volumeUsdH24 = 3950.2388873152;
    assert.deepEqual(passesLiquidityFloor(p).reasons, [
      "reserve $225.66 < $30k",
      "24h volume $3.95k < $20k",
    ]);
  });

  it("GT score prints with 1 decimal in the brief", () => {
    const p = basePack();
    p.security.gtScore = 68.83116883116884;
    const b = renderBriefTemplate(p);
    assert.match(b.bullets.join(" "), /GT score 68\.8\b/);
    assert.ok(!b.bullets.join(" ").includes("68.83116883116884"));
  });
});

// ------------------------------------------- brief citations (the invariant)
// A brief must never cite an index that is not in its Sources — for fixtures,
// for a listed live pack, and for an unlisted live pack.

function assertCitationsResolve(pack: EvidencePack): void {
  const b = renderBriefTemplate(pack);
  const known = new Set(b.sources.map((s) => s.n));
  const text = [b.priceLine, ...b.bullets, b.xDraft].join("\n");
  for (const n of citedNumbers(text)) assert.ok(known.has(n), `[${n}] cited but not in Sources`);
}

describe("brief citations (invariant)", () => {
  it("every citation resolves in all three fixtures", () => {
    for (const f of ["pixel", "bonk", "orbit"]) assertCitationsResolve(loadPack(resolve("fixtures", `${f}.json`)));
  });

  it("every citation resolves in a listed live pack (stub)", async () => {
    const pack = await buildPack(stubClient(), MINT, hint, { now: NOW, newPoolsRaw: [rawPool] });
    assertCitationsResolve(pack);
  });

  it("unlisted pack still calls insights/news/info — the missing endpoints exist", async () => {
    const pack = await buildPack(stubClient({ noCoinId: true }), MINT, hint, { now: NOW, newPoolsRaw: [rawPool] });
    const paths = pack.sources.map((s) => s.path);
    assert.equal(pack.sources.length, 6);
    assert.ok(paths.some((p) => p.startsWith("/insights")), "insights call recorded");
    assert.ok(paths.some((p) => p.startsWith("/news")), "news call recorded");
    assert.ok(paths.some((p) => p.endsWith("/info")), "info (GT safety) call recorded");
    assert.ok(pack.sources.every((s) => s.fetchedAtWib.length > 0), "every source has a timestamp");
    const b = renderBriefTemplate(pack);
    const insights = b.bullets.find((l) => l.startsWith("Insights / news")) ?? "";
    assert.match(insights, /mentioning PIXEL/);
    assert.ok(insights.includes("[4][5]"), "insights/news cite the real calls");
    assertCitationsResolve(pack);
  });
});

// ---------------------------------------------------------- price cross-check

describe("price cross-check", () => {
  it("diff > 2% forces confidence Low even with supporting flow", () => {
    const p = basePack(); // has txnsH1 + volumeUsdH1 -> would be Medium
    p.priceCrossCheck = { tokenDataPriceUsd: 0.01, tokenPricePriceUsd: 0.0105, diffPct: 5 };
    assert.equal(computeConfidence(p), "Low");
    const ok = basePack();
    ok.priceCrossCheck = { tokenDataPriceUsd: 0.01, tokenPricePriceUsd: 0.0101, diffPct: 1 };
    assert.equal(computeConfidence(ok), "Medium");
  });

  it("the brief says so and cites the token_price call (Jesus, live run 4 Dec)", () => {
    const p = liveStylePack();
    p.event.priceUsd = 0.0003782524042;
    const diffPct = (Math.abs(0.00039154867353011224 - 0.0003782524042) / 0.0003782524042) * 100;
    p.priceCrossCheck = { tokenDataPriceUsd: 0.0003782524042, tokenPricePriceUsd: 0.00039154867353011224, diffPct };
    assert.equal(computeConfidence(p), "Low");
    const b = renderBriefTemplate(p);
    const check = b.bullets.find((l) => l.startsWith("Price check")) ?? "";
    assert.match(check, /disagree by 3\.5%/);
    assert.ok(check.includes("[4]"), "cites the token_price call");
    assert.ok(check.includes("Confidence set to Low"));
    assert.match(b.priceLine, /\$0\.0003783/);
    assert.equal(numberGuard([b.priceLine, ...b.bullets, b.xDraft].join(" "), p).ok, true);
  });

  it("buildPack stores the cross-check when token_price disagrees", async () => {
    const pack = await buildPack(stubClient({ priceMismatch: true }), MINT, hint, { now: NOW, newPoolsRaw: [rawPool] });
    assert.ok(pack.priceCrossCheck);
    assert.ok(pack.priceCrossCheck!.diffPct > 2);
    assert.equal(computeConfidence(pack), "Low");
    const b = renderBriefTemplate(pack);
    assert.ok(b.bullets.some((l) => l.startsWith("Price check")));
    assertCitationsResolve(pack);
  });
});

// ------------------------------------------------------- runLiveScan counters

interface ScanSpec { symbol: string; h1: number; reserve: number; vol24: number; price: number; }

/** Canned discovery + pack data for runLiveScan: no network, no key. */
function scanStub(specs: ScanSpec[]): CgClientLike {
  const mintFor = (i: number) => `ScanMint${String(i).padStart(2, "0")}${"a".repeat(30)}`;
  const byMint = new Map(specs.map((s, i) => [mintFor(i), { ...s, mint: mintFor(i) }]));
  const poolFor = (spec: ScanSpec & { mint: string }) => ({
    id: `solana_Pool${spec.symbol}`,
    type: "pool",
    attributes: {
      address: `Pool${spec.symbol}`,
      name: `${spec.symbol} / SOL`,
      pool_created_at: "2026-12-01T00:00:00Z",
      reserve_in_usd: String(spec.reserve),
      price_change_percentage: { h1: String(spec.h1) },
      volume_usd: { h24: String(spec.vol24) },
      base_token_price_usd: String(spec.price),
    },
    relationships: {
      base_token: { data: { id: `solana_${spec.mint}`, type: "token" } },
      quote_token: { data: { id: "solana_So11111111111111111111111111111111111111112", type: "token" } },
      dex: { data: { id: "pumpswap", type: "dex" } },
    },
  });
  let calls = 0;
  const get = async <T>(path: string): Promise<T> => {
    calls++;
    if (path === "/onchain/networks/solana/trending_pools") {
      const pools = [...byMint.values()].map(poolFor);
      return {
        data: pools,
        included: [...byMint.values()].map((s) => ({
          id: `solana_${s.mint}`, type: "token",
          attributes: { address: s.mint, name: s.symbol, symbol: s.symbol, coingecko_coin_id: null },
        })),
      } as T;
    }
    if (path === "/onchain/networks/solana/new_pools") return { data: [], included: [] } as T;
    if (path === "/coins/top_gainers_losers") return { top_gainers: [], top_losers: [] } as T;
    const m = path.match(/^\/onchain\/networks\/solana\/tokens\/([^/]+)(\/info|\/pools)?$/);
    if (m) {
      const spec = byMint.get(m[1]);
      if (!spec) throw new Error(`scanStub: unknown mint ${m[1]}`);
      if (m[2] === "/info") {
        return { data: { attributes: { name: spec.symbol, symbol: spec.symbol, gt_score: 70, gt_verified: false, categories: [], gt_category_ids: [], holders: { count: 1000, distribution_percentage: { top_10: "20.0" } }, mint_authority: "no", freeze_authority: "no", is_honeypot: false, is_nsfw: false, developer_holding_percentage: "1.0" } } } as T;
      }
      if (m[2] === "/pools") return { data: [poolFor(spec)] } as T;
      return { data: { attributes: { address: spec.mint, name: spec.symbol, symbol: spec.symbol, price_usd: String(spec.price), total_reserve_in_usd: String(spec.reserve), volume_usd: { h24: String(spec.vol24) }, coingecko_coin_id: null }, relationships: { top_pools: { data: [{ id: `solana_Pool${spec.symbol}` }] } }, included: [poolFor(spec)] } } as T;
    }
    if (path === "/insights" || path === "/news") return [] as T;
    if (path === "/coins/categories") {
      return [
        { id: "solana-meme", name: "Solana Meme", market_cap_change_24h: 3.0 },
        { id: "defi", name: "DeFi", market_cap_change_24h: -1.5 },
      ] as T;
    }
    if (path.startsWith("/onchain/simple/networks/solana/token_price/")) {
      const mint = path.split("/").pop() ?? "";
      const spec = byMint.get(mint);
      if (!spec) throw new Error(`scanStub: unknown mint ${mint}`);
      return { data: { attributes: { token_prices: { [mint]: String(spec.price) } } } } as T;
    }
    throw new Error(`scanStub: unexpected path ${path}`);
  };
  return {
    get liveCalls() { return calls; },
    get,
    ping: async () => true,
    key: async () => ({ plan: "Analyst" }),
  };
}

describe("runLiveScan counters", () => {
  const FILTER_SPECS: ScanSpec[] = [
    { symbol: "FLOORA", h1: 40, reserve: 10_000, vol24: 100_000, price: 0.01 },
    { symbol: "FLOORB", h1: 35, reserve: 10_000, vol24: 100_000, price: 0.01 },
    { symbol: "FLOORC", h1: 30, reserve: 50_000, vol24: 5_000, price: 0.01 },
    { symbol: "PASSA", h1: 20, reserve: 50_000, vol24: 100_000, price: 0.01 },
    { symbol: "PASSB", h1: 18, reserve: 50_000, vol24: 100_000, price: 0.01 },
    { symbol: "PASSC", h1: 16, reserve: 50_000, vol24: 100_000, price: 0.01 },
    { symbol: "PASSD", h1: 14, reserve: 50_000, vol24: 100_000, price: 0.01 },
    { symbol: "PASSE", h1: 12, reserve: 50_000, vol24: 100_000, price: 0.01 },
    { symbol: "SMALLA", h1: 5, reserve: 50_000, vol24: 100_000, price: 0.01 },
    { symbol: "SMALLB", h1: 4, reserve: 50_000, vol24: 100_000, price: 0.01 },
    { symbol: "SMALLC", h1: 3, reserve: 50_000, vol24: 100_000, price: 0.01 },
    { symbol: "SMALLD", h1: 2, reserve: 50_000, vol24: 100_000, price: 0.01 },
  ];

  it("filter story: 12 found, 8 sized, 3 floor-fail, 5 built, 0 untried", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gerak-scan-a-"));
    const r = await runLiveScan(scanStub(FILTER_SPECS), { packsDir: join(dir, "packs"), statePath: join(dir, "state.json"), now: NOW });
    assert.equal(r.discovered, 12);
    assert.equal(r.sizePassed, 8);
    assert.equal(r.dedupPassed, 8);
    assert.equal(r.attempted, 8);
    assert.equal(r.notAttempted, 0);
    assert.equal(r.capHit, false);
    assert.equal(r.packsBuilt, 5);
    assert.deepEqual(r.floorFail, { total: 3, reserve: 2, volume: 1 });
    assert.equal(r.safetySkipped, 0);
    assert.equal(r.buildErrors, 0);
    // The live map carries every sized candidate (movers), not just the
    // packed ones — floor-failed dust is excluded, same floors as the scan.
    assert.equal(r.mapCandidates.length, 8);
    const bySym = Object.fromEntries(r.mapCandidates.map((m) => [m.symbol, m]));
    assert.equal(bySym.PASSA.changePct, 20);
    assert.equal(bySym.PASSA.window, "1h");
    assert.equal(bySym.PASSA.priceUsd, 0.01);
    assert.equal(bySym.PASSA.volumeUsdH24, 100_000);
    assert.equal(bySym.PASSA.categoryName, "Onchain, unlisted");
    assert.equal(bySym.PASSA.label, "Whale-thin liquidity");
    assert.equal(bySym.PASSA.hasPack, true);
    assert.equal(bySym.PASSA.logoUrl, null);
    assert.equal(bySym.FLOORA.hasPack, false);
    assert.equal(bySym.FLOORA.label, "Unknown");
    assert.equal(bySym.FLOORA.categoryName, "Onchain, unlisted");
    assert.deepEqual(r.categoryChanges, { "Solana Meme": 3.0, DeFi: -1.5 });
  });

  it("cap story: 12 pass, 5 built, cap hit, 7 untried", async () => {
    const specs: ScanSpec[] = Array.from({ length: 12 }, (_, i) => ({
      symbol: `CAP${String(i).padStart(2, "0")}`,
      h1: 30 - i * 1.5,
      reserve: 50_000,
      vol24: 100_000,
      price: 0.01,
    }));
    const dir = mkdtempSync(join(tmpdir(), "gerak-scan-b-"));
    const r = await runLiveScan(scanStub(specs), { packsDir: join(dir, "packs"), statePath: join(dir, "state.json"), now: NOW });
    assert.equal(r.discovered, 12);
    assert.equal(r.sizePassed, 12);
    assert.equal(r.dedupPassed, 12);
    assert.equal(r.attempted, 5);
    assert.equal(r.notAttempted, 7);
    assert.equal(r.capHit, true);
    assert.equal(r.packsBuilt, 5);
    assert.deepEqual(r.floorFail, { total: 0, reserve: 0, volume: 0 });
    assert.equal(r.mapCandidates.length, 12);
  });
});

// ------------------------------------------------------------- token logos

describe("token logos", () => {
  it("listed pack uses the CoinGecko image, not the GT image_url", async () => {
    const pack = await buildPack(stubClient(), MINT, hint, { now: NOW, newPoolsRaw: [rawPool] });
    assert.equal(pack.logoUrl, "https://example.com/cg/pixel-small.png");
  });

  it("unlisted pack falls back to the GT token-info image_url", async () => {
    const pack = await buildPack(stubClient({ noCoinId: true }), MINT, hint, { now: NOW, newPoolsRaw: [rawPool] });
    assert.equal(pack.logoUrl, "https://example.com/gt/pixel.png");
  });

  it("discovery coinImage is reused (no extra /coins call in the pack)", async () => {
    // hint carries coinImage + coinCategories, so step 2f is skipped entirely.
    // The stub throws on unexpected paths, so a stray /coins call fails this test.
    const h = { ...hint, coinImage: "https://example.com/cg/pixel-small.png", coinCategories: ["Solana Meme"] };
    const pack = await buildPack(stubClient(), MINT, h, { now: NOW, newPoolsRaw: [rawPool] });
    assert.equal(pack.logoUrl, "https://example.com/cg/pixel-small.png");
  });

  it("fixtures carry logoUrl (real for listed, null for unlisted)", () => {
    const pixel = loadPack(resolve("fixtures", "pixel.json"));
    const bonk = loadPack(resolve("fixtures", "bonk.json"));
    const orbit = loadPack(resolve("fixtures", "orbit.json"));
    assert.match(pixel.logoUrl ?? "", /coin-images\.coingecko\.com\/coins\/images\/35100\/small\//);
    assert.match(bonk.logoUrl ?? "", /coin-images\.coingecko\.com\/coins\/images\/28600\/small\//);
    assert.equal(orbit.logoUrl, null);
  });

  it("map fixture: every tile has a logoUrl key (string or null)", () => {
    const map = JSON.parse(readFileSync(resolve("fixtures", "map.json"), "utf-8")) as {
      groups: { tiles: { symbol: string; logoUrl?: string | null }[] }[];
    };
    const tiles = map.groups.flatMap((g) => g.tiles);
    assert.equal(tiles.length, 11);
    for (const t of tiles) assert.ok("logoUrl" in t, `${t.symbol} is missing logoUrl`);
    assert.ok(tiles.filter((t) => t.logoUrl).length >= 8, "most tiles have a real logo");
  });

  // NOTE: the treemap assertions that used to live here (static tile logos,
  // 28/18px rules, hide-under-60px) were removed with the treemap itself.
  // The bubble map's page + fixture guards live in bubble.test.ts.
});
