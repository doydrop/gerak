// @gerak/core — live scanner + evidence pack builder (milestone 2).
// Reads CoinGecko / GeckoTerminal through CgClient. Never logs the key.
// A pack is written to disk BEFORE the template writer runs (see scan.ts).
// No signing, no spending, no Jupiter — read-only market data.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { type CgClientLike, type CallRecord } from "./coingecko.js";
import {
  type EvidencePack,
  type Brief,
  type TriggerWindow,
  type SourceRef,
  type CauseLabel,
  FLOORS,
  SIZE_RULES,
  DEDUP_MINUTES,
  REBRIEF_MOVE_PCT,
  MAX_BRIEFS_PER_POLL,
  CAUSE_THRESHOLDS,
  passesLiquidityFloor,
  triggerWindow,
  computeCauseLabel,
  renderBriefTemplate,
  fmtPrice,
} from "./index.js";

// ------------------------------------------------------------ raw shapes
// GeckoTerminal JSON:API. Numbers arrive as strings; parse defensively.

interface GtPoolAttr {
  address: string;
  name: string;
  pool_created_at: string;
  fdv_usd?: string | null;
  market_cap_usd?: string | null;
  base_token_price_usd?: string;
  price_change_percentage?: Record<string, string>;
  transactions?: Record<string, { buys: number; sells: number }>;
  volume_usd?: Record<string, string>;
  reserve_in_usd?: string;
}
interface GtPool {
  id: string;
  type: string;
  attributes: GtPoolAttr;
  relationships: {
    base_token: { data: { id: string; type: string } };
    quote_token: { data: { id: string; type: string } };
    dex: { data: { id: string; type: string } };
  };
}
interface GtTokenAttr {
  address: string;
  name: string;
  symbol: string;
  decimals?: number;
  coingecko_coin_id?: string | null;
}
interface GtIncluded {
  id: string;
  type: string;
  attributes: GtTokenAttr | GtPoolAttr | { name: string };
}
interface GtList<T> {
  data: T[];
  included?: GtIncluded[];
}

const toNum = (v: string | number | null | undefined): number | null => {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * ISO timestamp with the +07:00 offset, e.g. "2026-12-04T18:20:00+07:00".
 * Pack timestamp fields MUST use this, not the display format
 * ("4 Dec 2026 18:20 WIB") — `new Date()` cannot parse the latter, so
 * hoursBetween() would return NaN and the News label could never fire.
 * Fixtures already use this format.
 */
export const isoWib = (d: Date): string => {
  const t = new Date(d.getTime() + 7 * 3_600_000);
  return t.toISOString().replace("Z", "+07:00");
};
const toPct = (v: string | number | null | undefined): number | undefined => {
  const n = toNum(v);
  return n === null ? undefined : n;
};

/** "solana_<mint>" -> "<mint>". */
const stripNetwork = (id: string): string => id.replace(/^solana_/, "");

/** Well-known quote mints — never a long-tail candidate as base token. */
export const QUOTE_MINTS = new Set([
  "So11111111111111111111111111111111111111112", // SOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

// -------------------------------------------------------------- candidates

export interface Candidate {
  mint: string;
  symbol: string;
  name: string;
  dex: string;
  pair: string;
  poolAddress: string;
  priceUsd: number;
  changesPct: { h1?: number; h6?: number; h24?: number };
  reserveUsd: number;
  volumeUsdH24: number;
  poolCreatedAt: string | null;
  source: "trending" | "new" | "gainers";
  coinId?: string;
  /** CoinGecko `image.small` for this coin, when already fetched during
   * discovery (saves a call in the pack build). */
  coinImage?: string | null;
  /** Coin categories, when already fetched during discovery (saves a call). */
  coinCategories?: string[];
}

function poolToCandidate(pool: GtPool, included: GtIncluded[] | undefined, source: Candidate["source"]): Candidate | null {
  const baseId = stripNetwork(pool.relationships.base_token.data.id);
  if (QUOTE_MINTS.has(baseId)) return null;
  const base = included?.find((i) => i.id === pool.relationships.base_token.data.id);
  const attr = pool.attributes;
  const tokenAttr = base && base.type === "token" ? (base.attributes as GtTokenAttr) : null;
  const name = attr.name ?? "";
  const symbol = tokenAttr?.symbol ?? name.split(" / ")[0] ?? "???";
  const changes = attr.price_change_percentage ?? {};
  return {
    mint: baseId,
    symbol,
    name: tokenAttr?.name ?? symbol,
    dex: pool.relationships.dex.data.id,
    pair: name,
    poolAddress: attr.address,
    priceUsd: toNum(attr.base_token_price_usd) ?? 0,
    changesPct: { h1: toPct(changes.h1), h6: toPct(changes.h6), h24: toPct(changes.h24) },
    reserveUsd: toNum(attr.reserve_in_usd) ?? 0,
    volumeUsdH24: toNum(attr.volume_usd?.h24) ?? 0,
    poolCreatedAt: attr.pool_created_at ?? null,
    source,
    coinId: tokenAttr?.coingecko_coin_id ?? undefined,
  };
}

export interface Discovery {
  candidates: Candidate[];
  /** Raw new-pools list, reused as pack evidence (step 2d) without re-fetch. */
  newPoolsRaw: GtPool[];
  gainersSolana: { checked: number; solana: number };
}

/**
 * Step 1 — find candidates, Solana only.
 * (a) trending pools 1h (+6h/24h if the 1h list is thin),
 * (b) new pools, (c) top gainers/losers + Solana check via /coins/{id}.
 */
export async function discoverCandidates(client: CgClientLike): Promise<Discovery> {
  const byMint = new Map<string, Candidate>();
  const add = (c: Candidate | null) => {
    if (c && !byMint.has(c.mint)) byMint.set(c.mint, c);
  };

  // 1a — trending pools. 1h first; 6h/24h only if the list is thin.
  const durations: ("1h" | "6h" | "24h")[] = ["1h"];
  const t1 = await client.get<GtList<GtPool>>("/onchain/networks/solana/trending_pools", {
    duration: "1h",
    include: "base_token,quote_token,dex",
  });
  if (t1.data.length < 10) durations.push("6h", "24h");
  for (const pool of t1.data) add(poolToCandidate(pool, t1.included, "trending"));
  for (const d of durations.slice(1)) {
    const res = await client.get<GtList<GtPool>>("/onchain/networks/solana/trending_pools", {
      duration: d,
      include: "base_token,quote_token,dex",
    });
    for (const pool of res.data) add(poolToCandidate(pool, res.included, "trending"));
  }

  // 1b — new pools (past 48h).
  const np = await client.get<GtList<GtPool>>("/onchain/networks/solana/new_pools", {
    include: "base_token,quote_token,dex",
  });
  for (const pool of np.data) add(poolToCandidate(pool, np.included, "new"));

  // 1c — top gainers/losers (Analyst). Size-filter FIRST so the /coins/{id}
  // Solana check only runs for coins that already move enough. Note: this
  // endpoint has no 6h change field — 1c candidates only carry 1h/24h.
  let checked = 0;
  let solana = 0;
  for (const duration of ["1h", "24h"] as const) {
    const gl = await client.get<{
      top_gainers: { id: string; symbol: string; name: string; usd: number; usd_24h_vol: number; usd_1h_change: number | null; usd_24h_change: number | null }[];
      top_losers: { id: string; symbol: string; name: string; usd: number; usd_24h_vol: number; usd_1h_change: number | null; usd_24h_change: number | null }[];
    }>("/coins/top_gainers_losers", {
      vs_currency: "usd",
      duration,
      price_change_percentage: "1h,24h,7d",
      top_coins: "all",
    });
    for (const coin of [...gl.top_gainers, ...gl.top_losers]) {
      const h1 = coin.usd_1h_change ?? undefined;
      const h24 = coin.usd_24h_change ?? undefined;
      const moves =
        (h1 !== undefined && Math.abs(h1) >= SIZE_RULES["1h"]) ||
        (h24 !== undefined && Math.abs(h24) >= SIZE_RULES["24h"]);
      if (!moves) continue;
      // 1d — Solana check via /coins/{id} (minimal fields).
      checked++;
      const detail = await client.get<{
        id: string;
        platforms?: Record<string, string>;
        detail_platforms?: Record<string, { contract_address: string }>;
        categories?: string[];
        image?: { thumb?: string; small?: string; large?: string };
      }>(`/coins/${coin.id}`, {
        localization: false,
        tickers: false,
        market_data: false,
        community_data: false,
        developer_data: false,
      });
      const mint =
        detail.platforms?.["solana"] ?? detail.detail_platforms?.["solana"]?.contract_address;
      if (!mint && detail.id !== "solana") continue;
      solana++;
      add({
        mint: mint ?? "So11111111111111111111111111111111111111112",
        symbol: coin.symbol.toUpperCase(),
        name: coin.name,
        dex: "",
        pair: `${coin.symbol.toUpperCase()}/SOL`,
        poolAddress: "",
        priceUsd: coin.usd,
        changesPct: { h1, h24 },
        reserveUsd: 0, // unknown until the pack build fetches the top pool
        volumeUsdH24: coin.usd_24h_vol,
        poolCreatedAt: null,
        source: "gainers",
        coinId: coin.id,
        coinImage: detail.image?.small ?? detail.image?.thumb ?? null,
        coinCategories: detail.categories,
      });
    }
  }

  return { candidates: [...byMint.values()], newPoolsRaw: np.data, gainersSolana: { checked, solana } };
}

// ------------------------------------------------------------ skip control

/** Thrown when a candidate must not be briefed (honeypot / NSFW). */
export class SkipCandidate extends Error {
  constructor(public readonly reason: string) {
    super(`skip candidate: ${reason}`);
    this.name = "SkipCandidate";
  }
}

// -------------------------------------------------------------- pack build

export interface BuildPackOpts {
  /** Raw new-pools list from discovery (step 2d reuses it, no re-fetch). */
  newPoolsRaw?: GtPool[];
  /** Coin categories already fetched during discovery (skips step 2f). */
  coinCategories?: string[];
  /** Pre-known CoinGecko coin id (from token data / discovery). */
  coinId?: string;
  now?: Date;
}

interface TokenDataAttr {
  address: string;
  name: string;
  symbol: string;
  coingecko_coin_id?: string | null;
  price_usd?: string;
  fdv_usd?: string | null;
  total_reserve_in_usd?: string;
  volume_usd?: { h24?: string };
  market_cap_usd?: string | null;
  launchpad_details?: unknown;
}
interface TokenInfoAttr {
  name: string;
  symbol: string;
  coingecko_coin_id?: string | null;
  image_url?: string | null;
  gt_score?: number | null;
  gt_verified?: boolean;
  categories?: string[];
  gt_category_ids?: string[];
  holders?: {
    count?: number | null;
    distribution_percentage?: Record<string, string>;
  };
  mint_authority?: string | null;
  freeze_authority?: string | null;
  is_honeypot?: boolean | "unknown";
  is_nsfw?: boolean;
  developer_holding_percentage?: string | null;
}

const mapAuthority = (v: string | null | undefined): "live" | "revoked" | "unknown" => {
  if (v === null || v === undefined || v === "") return "unknown";
  if (v === "no") return "revoked";
  return "live"; // any other value means an authority is still set
};

const isoDate = (d: Date): string => d.toISOString().slice(0, 10);

/**
 * Steps 2a–2i + 0a/0b (ping/key happen in runLiveScan, not here).
 * Throws SkipCandidate on honeypot / NSFW. Never logs the API key.
 */
export async function buildPack(
  client: CgClientLike,
  mint: string,
  hint: Partial<Candidate> = {},
  opts: BuildPackOpts = {},
): Promise<EvidencePack> {
  const now = opts.now ?? new Date();
  const recs: CallRecord[] = [];
  const displayPath = (path: string, query?: Record<string, string | number | boolean | undefined>): string => {
    const qs = new URLSearchParams();
    if (query) {
      for (const [k, v] of Object.entries(query)) if (v !== undefined) qs.set(k, String(v));
    }
    const q = qs.toString();
    return q ? `${path}?${q}` : path;
  };
  const call = async <T>(
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
    note?: string,
  ): Promise<T> => {
    const r = await client.get<T>(path, query);
    recs.push({ method: "GET", path: displayPath(path, query), fetchedAt: new Date(), note });
    return r;
  };

  // 2a — token data (+ top pools for microstructure).
  const td = await call<{ data: { attributes: TokenDataAttr; relationships?: { top_pools?: { data: { id: string }[] } } }; included?: GtIncluded[] }>(
    `/onchain/networks/solana/tokens/${mint}`,
    { include: "top_pools" },
  );
  const ta = td.data.attributes;
  let coinId = ta.coingecko_coin_id ?? opts.coinId ?? hint.coinId ?? undefined;

  // 2b — token info (security facts). Honeypot / NSFW end the pack here.
  const ti = await call<{ data: { attributes: TokenInfoAttr } }>(
    `/onchain/networks/solana/tokens/${mint}/info`,
  );
  const ia = ti.data.attributes;
  if (ia.is_honeypot === true) throw new SkipCandidate("is_honeypot is true");
  if (ia.is_nsfw === true) throw new SkipCandidate("is_nsfw is true");
  if (ia.coingecko_coin_id) coinId = ia.coingecko_coin_id;

  // Symbol/name are needed below by the news mention filter (2g/2h).
  const symbol = ia.symbol || ta.symbol || hint.symbol || "???";
  const name = ia.name || ta.name || hint.name || symbol;

  // 2c — token pools; deepest pool wins as the top pool.
  const tp = await call<GtList<GtPool>>(`/onchain/networks/solana/tokens/${mint}/pools`);
  let topPool: GtPool | null = null;
  for (const p of tp.data) {
    if (!topPool || (toNum(p.attributes.reserve_in_usd) ?? 0) > (toNum(topPool.attributes.reserve_in_usd) ?? 0)) topPool = p;
  }
  if (!topPool && td.included) {
    const first = td.data.relationships?.top_pools?.data?.[0];
    topPool = (td.included.find((i) => i.id === first?.id && i.type === "pool") as GtPool | undefined) ?? null;
  }
  const pa = topPool?.attributes;
  const poolChanges = pa?.price_change_percentage ?? {};
  const changesPct: { m5?: number; h1?: number; h6?: number; h24?: number } = {
    h1: toPct(poolChanges.h1) ?? hint.changesPct?.h1,
    h6: toPct(poolChanges.h6) ?? hint.changesPct?.h6,
    h24: toPct(poolChanges.h24) ?? hint.changesPct?.h24,
  };
  const m5 = toPct(poolChanges.m5);
  if (m5 !== undefined) changesPct.m5 = m5;

  // Trigger window from the same rules as core.triggerWindow.
  const stub = { event: { changesPct } } as unknown as EvidencePack;
  let win = triggerWindow(stub);
  if (!win) {
    // Manual explain: no window crossed — use the largest move as the story.
    const entries: [TriggerWindow, number | undefined][] = [
      ["1h", changesPct.h1],
      ["6h", changesPct.h6],
      ["24h", changesPct.h24],
    ];
    let best: TriggerWindow = "24h";
    let bestAbs = -1;
    for (const [w, v] of entries) {
      if (v !== undefined && Math.abs(v) > bestAbs) {
        best = w;
        bestAbs = Math.abs(v);
      }
    }
    win = best;
  }
  const triggerKey = win === "1h" ? "h1" : win === "6h" ? "h6" : "h24";
  const triggerChangePct = changesPct[triggerKey] ?? 0;

  // 2d — new pools for this mint (reuse discovery list, no re-fetch).
  const newPools: EvidencePack["newPools"] = [];
  for (const pool of opts.newPoolsRaw ?? []) {
    const baseId = stripNetwork(pool.relationships.base_token.data.id);
    if (baseId !== mint) continue;
    const created = new Date(pool.attributes.pool_created_at);
    const ageHours = Math.round(((now.getTime() - created.getTime()) / 3_600_000) * 10) / 10;
    if (ageHours > CAUSE_THRESHOLDS.newPoolWindowHours) continue;
    newPools.push({
      poolAddress: pool.attributes.address,
      dex: pool.relationships.dex.data.id,
      pair: pool.attributes.name,
      reserveUsd: toNum(pool.attributes.reserve_in_usd) ?? 0,
      createdAtWib: isoWib(created),
      ageHours,
    });
  }

  // 2e + 2f — CoinGecko categories, matched by name (never GT categories).
  // The /coins/{id} call also carries the coin image (logo) when fetched here.
  let categoryCg: EvidencePack["categoryCg"] = null;
  let coinCategories: string[] | undefined = opts.coinCategories ?? hint.coinCategories;
  let coinImage: string | null = hint.coinImage ?? null;
  if (!coinCategories && coinId) {
    const coin = await call<{ categories?: string[]; image?: { thumb?: string; small?: string; large?: string } }>(`/coins/${coinId}`, {
      localization: false,
      tickers: false,
      market_data: false,
      community_data: false,
      developer_data: false,
    });
    coinCategories = coin.categories;
    coinImage ??= coin.image?.small ?? coin.image?.thumb ?? null;
  }
  if (coinCategories && coinCategories.length > 0) {
    const cats = await call<{ id: string; name: string; market_cap_change_24h: number | null }[]>(
      "/coins/categories",
      { order: "market_cap_change_24h_desc" },
    );
    const byName = new Map(cats.map((c) => [c.name.toLowerCase(), c]));
    for (const name of coinCategories) {
      const hit = byName.get(name.toLowerCase());
      if (hit) {
        categoryCg = { id: hit.id, name: hit.name, marketCapChange24h: hit.market_cap_change_24h };
        break;
      }
    }
  }

  // 2g — Coin Insights (Analyst). Always called: coin-scoped when the token
  // has a CoinGecko id, otherwise the general 48h feed filtered by a
  // symbol/name mention — an unlisted token can still make real news.
  // Empty is a fact, not a gap to fill. A failing call (e.g. the endpoint
  // requires coin_id) is skipped, never fatal to the pack: the writer then
  // cites the info call for the empty state instead of a missing index.
  const insights: EvidencePack["insights"] = [];
  const escRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const mentionsToken = (text: string): boolean => {
    if (symbol === "???") return false;
    return new RegExp(`\\b(${escRe(symbol)}|${escRe(name)})\\b`, "i").test(text);
  };
  const from48h = new Date(now.getTime() - CAUSE_THRESHOLDS.newsWindowHours * 3_600_000);
  try {
    const items = await call<{ title: string; description?: string; posted_at: string }[]>("/insights", {
      ...(coinId ? { coin_id: coinId } : {}),
      per_page: 20,
      from: isoDate(from48h),
      to: isoDate(now),
    });
    for (const it of items) {
      if (now.getTime() - new Date(it.posted_at).getTime() > CAUSE_THRESHOLDS.newsWindowHours * 3_600_000) continue;
      if (!coinId && !mentionsToken(`${it.title} ${it.description ?? ""}`)) continue;
      insights.push({ title: it.title, postedAtWib: isoWib(new Date(it.posted_at)) });
    }
    if (items.length === 0) {
      const last = recs[recs.length - 1];
      if (last) last.note = "empty in range";
    }
  } catch {
    // No insights source is recorded; the writer falls back to the info call.
  }

  // 2h — News (Analyst). Same rule as 2g.
  const news: EvidencePack["news"] = [];
  try {
    const items = await call<{ title: string; url: string; source_name: string; posted_at: string }[]>("/news", {
      ...(coinId ? { coin_id: coinId } : {}),
      type: "news",
      per_page: 20,
      language: "en",
    });
    for (const it of items) {
      if (now.getTime() - new Date(it.posted_at).getTime() > CAUSE_THRESHOLDS.newsWindowHours * 3_600_000) continue;
      if (!coinId && !mentionsToken(it.title)) continue;
      news.push({ title: it.title, url: it.url, sourceName: it.source_name, postedAtWib: isoWib(new Date(it.posted_at)) });
    }
    if (items.length === 0) {
      const last = recs[recs.length - 1];
      if (last) last.note = "empty in range";
    }
  } catch {
    // No news source is recorded; the writer falls back to the info call.
  }

  // 2i — token price cross-check (only the verified include flag).
  const px = await call<{
    data: {
      attributes: {
        token_prices: Record<string, string>;
        h24_price_change_percentage?: Record<string, string>;
      };
    };
  }>(`/onchain/simple/networks/solana/token_price/${mint}`, { include_24hr_price_change: true });
  const xPrice = toNum(px.data.attributes.token_prices[mint]);
  const xChg = toPct(px.data.attributes.h24_price_change_percentage?.[mint]);
  const priceUsd = toNum(ta.price_usd) ?? xPrice ?? hint.priceUsd ?? 0;
  // Cross-check is stored in the pack (raw values) whenever both prices
  // exist; diff > 2% forces confidence Low and gets its own brief bullet.
  let priceCrossCheck: EvidencePack["priceCrossCheck"];
  if (xPrice !== null && priceUsd > 0) {
    const diffPct = (Math.abs(xPrice - priceUsd) / priceUsd) * 100;
    priceCrossCheck = { tokenDataPriceUsd: priceUsd, tokenPricePriceUsd: xPrice, diffPct };
    if (diffPct > 2) {
      const last = recs[recs.length - 1];
      if (last)
        last.note = `cross-check price ${fmtPrice(xPrice)} vs token-data ${fmtPrice(priceUsd)} (diff ${diffPct.toFixed(1)}% > 2%)`;
    }
  }
  if (xChg !== undefined && changesPct.h24 === undefined) changesPct.h24 = xChg;

  const sources: SourceRef[] = recs.map((r, i) => ({
    n: i + 1,
    method: r.method,
    path: r.path,
    fetchedAtWib: isoWib(r.fetchedAt),
    note: r.note,
  }));

  const top10 = ia.holders?.distribution_percentage?.["top_10"];
  const pack: EvidencePack = {
    fixture: false,
    event: {
      mint,
      symbol,
      name,
      triggerWindow: win,
      triggerThresholdPct: SIZE_RULES[win],
      triggerChangePct,
      detectedAtWib: isoWib(now),
      detectedAtUtc: now.toISOString(),
      priceUsd,
      changesPct,
      pair: pa?.name ?? hint.pair ?? `${symbol}/SOL`,
      dex: topPool?.relationships.dex.data.id ?? hint.dex ?? "",
      topPoolAddress: pa?.address ?? hint.poolAddress ?? "",
    },
    liquidity: {
      reserveUsd: toNum(pa?.reserve_in_usd) ?? toNum(ta.total_reserve_in_usd) ?? hint.reserveUsd ?? 0,
      volumeUsdH24: toNum(ta.volume_usd?.h24) ?? toNum(pa?.volume_usd?.h24) ?? hint.volumeUsdH24 ?? 0,
      volumeUsdH1: toNum(pa?.volume_usd?.h1) ?? undefined,
      txnsH1: pa?.transactions?.h1 ? { buys: pa.transactions.h1.buys, sells: pa.transactions.h1.sells } : undefined,
    },
    security: {
      gtScore: ia.gt_score ?? null,
      mintAuthority: mapAuthority(ia.mint_authority),
      freezeAuthority: mapAuthority(ia.freeze_authority),
      isHoneypot: false, // true throws SkipCandidate above, so it never reaches here
      holders: ia.holders
        ? { count: ia.holders.count ?? null, top10Pct: top10 !== undefined ? toNum(top10) : null }
        : undefined,
      devHoldingPct: toNum(ia.developer_holding_percentage) ?? undefined,
    },
    categoryCg,
    categoryGt: ia.gt_category_ids ?? [],
    newPools,
    insights,
    news,
    priceCrossCheck,
    // Listed coins: CoinGecko image (from discovery or step 2f). Unlisted:
    // GeckoTerminal token-info image_url. Null when neither has one.
    logoUrl: coinImage ?? (ia.image_url ?? null),
    sources,
  };
  return pack;
}

// ------------------------------------------------------------ pack on disk

export function packFileName(pack: EvidencePack): string {
  const iso = pack.event.detectedAtUtc.replace(/[:.]/g, "-");
  return `${pack.event.mint}-${iso}.json`;
}

/** Write the pack BEFORE the writer runs. Caller renders the brief after. */
export function writePack(pack: EvidencePack, packsDir: string): string {
  mkdirSync(packsDir, { recursive: true });
  const file = join(packsDir, packFileName(pack));
  writeFileSync(file, JSON.stringify(pack, null, 2) + "\n", "utf-8");
  return file;
}

// ------------------------------------------------------------------- dedup

export interface DedupState {
  [mint: string]: { lastBriefedAtIso: string; lastBriefedPriceUsd: number };
}

export function loadDedupState(path: string): DedupState {
  try {
    if (!existsSync(path)) return {};
    return JSON.parse(readFileSync(path, "utf-8")) as DedupState;
  } catch {
    return {};
  }
}

export function saveDedupState(path: string, state: DedupState): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(state, null, 2) + "\n", "utf-8");
}

/** Same mint is not briefed again within 60 min, unless it moved ≥20%. */
export function isDueForRebrief(
  state: DedupState,
  mint: string,
  priceUsd: number,
  now: Date = new Date(),
): { due: boolean; reason: string } {
  const prev = state[mint];
  if (!prev) return { due: true, reason: "first brief" };
  const mins = (now.getTime() - new Date(prev.lastBriefedAtIso).getTime()) / 60_000;
  if (mins >= DEDUP_MINUTES) return { due: true, reason: `${Math.round(mins)}m since last brief` };
  if (prev.lastBriefedPriceUsd > 0) {
    const move = Math.abs(priceUsd - prev.lastBriefedPriceUsd) / prev.lastBriefedPriceUsd;
    if (move >= REBRIEF_MOVE_PCT / 100) {
      return { due: true, reason: `moved ${(move * 100).toFixed(1)}% since last brief` };
    }
    return { due: false, reason: `briefed ${Math.round(mins)}m ago, moved only ${(move * 100).toFixed(1)}%` };
  }
  return { due: false, reason: `briefed ${Math.round(mins)}m ago` };
}

// ------------------------------------------------------------- scan cycle

export interface ScanResult {
  mode: "live";
  startedAt: Date;
  durationMs: number;
  pingOk: boolean;
  keyInfo: unknown;
  discovered: number;
  sizePassed: number;
  dedupPassed: number;
  packsBuilt: number;
  /** Pack builds attempted (loop iterations); the rest of `due` was never tried. */
  attempted: number;
  notAttempted: number;
  /** True only when the 5-brief cap stopped further briefs while candidates remained. */
  capHit: boolean;
  /** Why packs were not built: floor filter, safety skips, build errors. */
  floorFail: { total: number; reserve: number; volume: number };
  safetySkipped: number;
  buildErrors: number;
  skipped: { symbol: string; reason: string }[];
  gainersSolana: { checked: number; solana: number };
  briefs: Brief[];
  packs: EvidencePack[];
  files: string[];
  liveCalls: number;
  /** Every size-passed candidate, packed or not — the live Map's bubbles. */
  mapCandidates: MapCandidate[];
  /** CoinGecko category name -> 24h market-cap change % (null when unknown). */
  categoryChanges: Record<string, number | null>;
}

/** One bubble on the live Map: a size-passed mover, with a pack when built. */
export interface MapCandidate {
  mint: string;
  symbol: string;
  changePct: number;
  window: TriggerWindow;
  priceUsd: number;
  volumeUsdH24: number;
  logoUrl: string | null;
  categoryName: string;
  label: CauseLabel;
  hasPack: boolean;
}

/** MapCandidate rows from the size-passed candidates. A packed candidate
 * takes its window/change/label/logo from the pack (the authoritative
 * brief); an unpacked one keeps its discovery values and label Unknown. */
export function toMapCandidates(sized: Candidate[], packs: EvidencePack[]): MapCandidate[] {
  const packByMint = new Map(packs.map((p) => [p.event.mint, p]));
  return sized.map((c) => {
    const pack = packByMint.get(c.mint);
    const stub = { event: { changesPct: c.changesPct } } as unknown as EvidencePack;
    const win = pack?.event.triggerWindow ?? triggerWindow(stub) ?? "1h";
    const changePct =
      pack?.event.triggerChangePct ??
      (win === "1h" ? c.changesPct.h1 : win === "6h" ? c.changesPct.h6 : c.changesPct.h24) ??
      0;
    return {
      mint: c.mint,
      symbol: c.symbol,
      changePct,
      window: win,
      priceUsd: pack?.event.priceUsd ?? c.priceUsd,
      volumeUsdH24: pack?.liquidity.volumeUsdH24 ?? c.volumeUsdH24,
      logoUrl: pack?.logoUrl ?? c.coinImage ?? null,
      categoryName: pack?.categoryCg?.name ?? c.coinCategories?.[0] ?? "Onchain, unlisted",
      label: pack ? computeCauseLabel(pack) : "Unknown",
      hasPack: pack !== undefined,
    };
  });
}

export interface RunLiveScanOpts {
  packsDir: string;
  statePath: string;
  /** Manual "Explain this mint" — bypasses the size rules, still full pack. */
  manualMint?: string;
  now?: Date;
}

/** One live poll: ping/key → discover → size → dedup → packs → floor → 5. */
export async function runLiveScan(client: CgClientLike, opts: RunLiveScanOpts): Promise<ScanResult> {
  const started = opts.now ?? new Date();
  const t0 = Date.now();

  const pingOk = await client.ping();
  if (!pingOk) throw new Error("CoinGecko /ping did not return gecko_says — aborting live scan.");
  const keyInfo = await client.key();

  const state = loadDedupState(opts.statePath);
  const briefs: Brief[] = [];
  const packs: EvidencePack[] = [];
  const files: string[] = [];
  const skipped: { symbol: string; reason: string }[] = [];

  if (opts.manualMint) {
    const mint = opts.manualMint;
    let attempted = 0;
    let safetySkipped = 0;
    const floorFail = { total: 0, reserve: 0, volume: 0 };
    try {
      attempted = 1;
      const pack = await buildPack(client, mint, {}, { now: started });
      const file = writePack(pack, opts.packsDir);
      const floor = passesLiquidityFloor(pack);
      if (!floor.pass) {
        // Manual explain still briefs — the floor result is reported, not a block.
        floorFail.total++;
        if (floor.reasons.some((r) => r.startsWith("reserve"))) floorFail.reserve++;
        if (floor.reasons.some((r) => r.startsWith("24h volume"))) floorFail.volume++;
        skipped.push({ symbol: pack.event.symbol, reason: `manual explain, floor FAIL (${floor.reasons.join("; ")}) — briefed anyway` });
      }
      packs.push(pack);
      files.push(file);
      briefs.push(renderBriefTemplate(pack));
      state[mint] = { lastBriefedAtIso: started.toISOString(), lastBriefedPriceUsd: pack.event.priceUsd };
    } catch (err) {
      if (err instanceof SkipCandidate) {
        safetySkipped = 1;
        skipped.push({ symbol: mint.slice(0, 8), reason: err.reason });
      } else {
        throw err;
      }
    }
    saveDedupState(opts.statePath, state);
    return {
      mode: "live",
      startedAt: started,
      durationMs: Date.now() - t0,
      pingOk,
      keyInfo,
      discovered: 1,
      sizePassed: 1,
      dedupPassed: 1,
      packsBuilt: packs.length,
      attempted,
      notAttempted: 0,
      capHit: false,
      floorFail,
      safetySkipped,
      buildErrors: 0,
      skipped,
      gainersSolana: { checked: 0, solana: 0 },
      briefs,
      packs,
      files,
      liveCalls: client.liveCalls,
      // Manual explain has no discovery universe — the map shows just this pack.
      mapCandidates:
        packs.length > 0
          ? toMapCandidates(
              [
                {
                  mint,
                  symbol: packs[0].event.symbol,
                  name: packs[0].event.name,
                  dex: packs[0].event.dex,
                  pair: packs[0].event.pair,
                  poolAddress: packs[0].event.topPoolAddress,
                  priceUsd: packs[0].event.priceUsd,
                  changesPct: packs[0].event.changesPct,
                  reserveUsd: packs[0].liquidity.reserveUsd,
                  volumeUsdH24: packs[0].liquidity.volumeUsdH24,
                  poolCreatedAt: null,
                  source: "trending",
                },
              ],
              packs,
            )
          : [],
      categoryChanges: {},
    };
  }

  const { candidates, newPoolsRaw, gainersSolana } = await discoverCandidates(client);

  // Size rules (any window crossing its threshold).
  const sized = candidates.filter((c) => {
    const stub = { event: { changesPct: c.changesPct } } as unknown as EvidencePack;
    return triggerWindow(stub) !== null;
  });

  // Dedup before spending calls on pack builds.
  const due: Candidate[] = [];
  for (const c of sized) {
    const d = isDueForRebrief(state, c.mint, c.priceUsd, started);
    if (d.due) due.push(c);
    else skipped.push({ symbol: c.symbol, reason: `dedup: ${d.reason}` });
  }

  // Priority: largest |1h|, then |6h|, then |24h|. Build up to 10 packs so
  // floor failures still leave room for 5 briefs.
  const prio = (c: Candidate): [number, number, number] => [
    Math.abs(c.changesPct.h1 ?? 0),
    Math.abs(c.changesPct.h6 ?? 0),
    Math.abs(c.changesPct.h24 ?? 0),
  ];
  due.sort((a, b) => {
    const pa = prio(a);
    const pb = prio(b);
    for (let i = 0; i < 3; i++) if (pb[i] !== pa[i]) return pb[i] - pa[i];
    return 0;
  });

  let attempted = 0;
  let capHit = false;
  const floorFail = { total: 0, reserve: 0, volume: 0 };
  let safetySkipped = 0;
  let buildErrors = 0;
  for (const c of due.slice(0, 10)) {
    if (packs.length >= MAX_BRIEFS_PER_POLL) {
      capHit = true;
      break;
    }
    attempted++;
    try {
      const pack = await buildPack(client, c.mint, c, { newPoolsRaw, now: started });
      const floor = passesLiquidityFloor(pack);
      if (!floor.pass) {
        floorFail.total++;
        if (floor.reasons.some((r) => r.startsWith("reserve"))) floorFail.reserve++;
        if (floor.reasons.some((r) => r.startsWith("24h volume"))) floorFail.volume++;
        skipped.push({ symbol: c.symbol, reason: `floor FAIL (${floor.reasons.join("; ")})` });
        continue;
      }
      const file = writePack(pack, opts.packsDir);
      packs.push(pack);
      files.push(file);
      briefs.push(renderBriefTemplate(pack));
      state[c.mint] = { lastBriefedAtIso: started.toISOString(), lastBriefedPriceUsd: pack.event.priceUsd };
    } catch (err) {
      if (err instanceof SkipCandidate) {
        if (/honeypot|nsfw/i.test(err.reason)) safetySkipped++;
        skipped.push({ symbol: c.symbol, reason: err.reason });
      } else if (err instanceof Error) {
        buildErrors++;
        skipped.push({ symbol: c.symbol, reason: `pack build failed: ${err.message}` });
      } else {
        throw err;
      }
    }
  }
  saveDedupState(opts.statePath, state);

  // Sector % values for the live Map — one call per scan, never per
  // candidate. A failure just means no sector numbers on the pads.
  const categoryChanges: Record<string, number | null> = {};
  try {
    const cats = await client.get<{ id: string; name: string; market_cap_change_24h: number | null }[]>(
      "/coins/categories",
      { order: "market_cap_change_24h_desc" },
    );
    for (const c of cats) categoryChanges[c.name] = c.market_cap_change_24h;
  } catch {
    // No sector % values; pads fall back to the neutral header.
  }

  return {
    mode: "live",
    startedAt: started,
    durationMs: Date.now() - t0,
    pingOk,
    keyInfo,
    discovered: candidates.length,
    sizePassed: sized.length,
    dedupPassed: due.length,
    packsBuilt: packs.length,
    attempted,
    notAttempted: due.length - attempted,
    capHit,
    floorFail,
    safetySkipped,
    buildErrors,
    skipped,
    gainersSolana,
    briefs,
    packs,
    files,
    liveCalls: client.liveCalls,
    mapCandidates: toMapCandidates(sized, packs),
    categoryChanges,
  };
}
