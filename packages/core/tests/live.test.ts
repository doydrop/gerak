// GERAK core — milestone 2 unit tests.
// Run: pnpm test  (tsx --test). No network, no key, no live calls.
// Fixtures are read from ../../fixtures (repo root).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import {
  passesLiquidityFloor,
  triggerWindow,
  computeCauseLabel,
  computeConfidence,
  renderBriefTemplate,
  numberGuard,
  loadPack,
  type EvidencePack,
} from "../src/index.js";
import {
  buildPack,
  isDueForRebrief,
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

  it("within 120 min and moved <10% -> not due", () => {
    const r = isDueForRebrief(state(30, 0.01), "Mint1111111111111111111111111111111111111111", 0.0102, NOW);
    assert.equal(r.due, false);
    assert.match(r.reason, /30m ago, moved only 2\.0%/);
  });

  it("within 120 min but moved >=10% -> due (re-move)", () => {
    const r = isDueForRebrief(state(30, 0.01), "Mint1111111111111111111111111111111111111111", 0.0112, NOW);
    assert.equal(r.due, true);
    assert.match(r.reason, /moved 12\.0%/);
  });

  it("older than 120 min -> due", () => {
    assert.equal(isDueForRebrief(state(130, 0.01), "Mint1111111111111111111111111111111111111111", 0.0102, NOW).due, true);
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

  it("Sector rotation when the category moves the same way (>= 2%)", () => {
    const p = basePack();
    p.event.changesPct = { m5: 1, h1: 12, h6: 8, h24: 9 };
    p.categoryCg = { id: "solana-meme", name: "Solana Meme", marketCapChange24h: 3.0 };
    assert.equal(computeCauseLabel(p), "Sector rotation");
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

function stubClient(overrides: { honeypot?: boolean } = {}): CgClientLike {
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
            coingecko_coin_id: "pixel",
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
      return { id: "pixel", categories: ["Solana Meme"], platforms: { solana: MINT } } as T;
    }
    if (path === "/insights" || path === "/news") return [] as T;
    if (path === `/onchain/simple/networks/solana/token_price/${MINT}`) {
      return {
        data: {
          attributes: {
            token_prices: { [MINT]: "0.00412" },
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
