// @gerak/core — deterministic heart of GERAK.
// No network, no LLM, no signing here. Everything is computed from an
// EvidencePack. The writer is a template; a model may only polish prose
// later, and only through the number guard below.

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// ---------------------------------------------------------------- types

export type CauseLabel =
  | "News"
  | "Sector rotation"
  | "New pool"
  | "Whale-thin liquidity"
  | "Unknown";

export type Confidence = "High" | "Medium" | "Low";
export type TriggerWindow = "1h" | "6h" | "24h";

export interface SourceRef {
  n: number;
  method: string;
  path: string;
  fetchedAtWib: string;
  note?: string;
}

export interface EvidencePack {
  fixture: boolean;
  event: {
    mint: string;
    symbol: string;
    name: string;
    triggerWindow: TriggerWindow;
    triggerThresholdPct: number;
    triggerChangePct: number;
    detectedAtWib: string;
    detectedAtUtc: string;
    priceUsd: number;
    changesPct: { m5?: number; h1?: number; h6?: number; h24?: number };
    pair: string;
    dex: string;
    topPoolAddress: string;
  };
  liquidity: {
    reserveUsd: number;
    volumeUsdH24: number;
    volumeUsdH1?: number;
    txnsH1?: { buys: number; sells: number };
  };
  security: {
    gtScore: number | null;
    mintAuthority: "live" | "revoked" | "unknown";
    freezeAuthority: "live" | "revoked" | "unknown";
    isHoneypot: boolean;
    holders?: { count: number | null; top10Pct: number | null };
    devHoldingPct?: number | null;
  };
  categoryCg: {
    id: string | null;
    name: string | null;
    marketCapChange24h: number | null;
  } | null;
  categoryGt: string[];
  newPools: {
    poolAddress: string;
    dex: string;
    pair: string;
    reserveUsd: number;
    createdAtWib: string;
    ageHours: number;
  }[];
  insights: { title: string; url?: string; postedAtWib: string }[];
  news: {
    title: string;
    url: string;
    sourceName: string;
    postedAtWib: string;
  }[];
  /** Token-data price vs token_price cross-check (2i). Present whenever both
   * prices were fetched; diffPct > 2 forces confidence Low (see below). */
  priceCrossCheck?: {
    tokenDataPriceUsd: number;
    tokenPricePriceUsd: number;
    diffPct: number;
  };
  /** Logo URL for the Map tile. CoinGecko `image.small` for listed coins,
   * else GeckoTerminal token-info `image_url`. Null when neither has one —
   * the tile then shows the first-letter fallback circle. */
  logoUrl: string | null;
  sources: SourceRef[];
  /** Expected outputs, recorded in fixtures so a scan can self-check. */
  expected?: { label: CauseLabel; confidence: Confidence };
}

export interface Brief {
  mint: string;
  symbol: string;
  headline: string;
  priceLine: string;
  bullets: string[];
  confidence: Confidence;
  label: CauseLabel;
  sources: SourceRef[];
  xDraft: string;
}

// ------------------------------------------------------- product defaults
// These are product defaults, NOT CoinGecko-documented cutoffs.

export const FLOORS = {
  reserveUsdMin: 30_000,
  volumeUsdH24Min: 20_000,
  topGainersVolumeUsdMin: 50_000,
} as const;

export const SIZE_RULES: Record<TriggerWindow, number> = {
  "1h": 10,
  "6h": 15,
  "24h": 20,
} as const;

export const DEDUP_MINUTES = 60;
export const REBRIEF_MOVE_PCT = 20;
export const MAX_BRIEFS_PER_POLL = 5;

export const CAUSE_THRESHOLDS = {
  // Category move needed for "Sector rotation". Spec §7: 3%. BONK's
  // category (Solana Meme, -2.1%) is below it, so BONK is Unknown.
  // One place to change it.
  categoryMovePct: 3,
  thinReserveUsd: 80_000,
  top10Pct: 45,
  oneSidedRatio: 0.7,
  newsWindowHours: 48,
  newPoolWindowHours: 48,
  newPoolReserveUsdMin: 30_000,
} as const;

// ------------------------------------------------------------ time helpers

export function formatWib(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d).replace(",", "") + " WIB";
}

export function hoursBetween(aIso: string, bIso: string): number {
  return Math.abs(new Date(aIso).getTime() - new Date(bIso).getTime()) / 3_600_000;
}

// ------------------------------------------------------------ floor checks

export function passesLiquidityFloor(pack: EvidencePack): {
  pass: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  if (pack.security.isHoneypot) reasons.push("is_honeypot is true");
  if (pack.liquidity.reserveUsd < FLOORS.reserveUsdMin)
    reasons.push(`reserve ${fmtUsd(pack.liquidity.reserveUsd)} < ${fmtUsd(FLOORS.reserveUsdMin)}`);
  if (pack.liquidity.volumeUsdH24 < FLOORS.volumeUsdH24Min)
    reasons.push(`24h volume ${fmtUsd(pack.liquidity.volumeUsdH24)} < ${fmtUsd(FLOORS.volumeUsdH24Min)}`);
  return { pass: reasons.length === 0, reasons };
}

/** First window (1h, then 6h, then 24h) that crosses its size threshold. */
export function triggerWindow(pack: EvidencePack): TriggerWindow | null {
  const c = pack.event.changesPct;
  if (c.h1 !== undefined && Math.abs(c.h1) >= SIZE_RULES["1h"]) return "1h";
  if (c.h6 !== undefined && Math.abs(c.h6) >= SIZE_RULES["6h"]) return "6h";
  if (c.h24 !== undefined && Math.abs(c.h24) >= SIZE_RULES["24h"]) return "24h";
  return null;
}

// ---------------------------------------------------------- cause labelling
// First rule that matches, in this order. Deterministic — never an LLM.

function hasNewsOrInsight48h(pack: EvidencePack): boolean {
  const now = pack.event.detectedAtWib;
  return (
    pack.insights.some((i) => hoursBetween(i.postedAtWib, now) <= CAUSE_THRESHOLDS.newsWindowHours) ||
    pack.news.some((n) => hoursBetween(n.postedAtWib, now) <= CAUSE_THRESHOLDS.newsWindowHours)
  );
}

function categoryMovesWithToken(pack: EvidencePack, minPct = CAUSE_THRESHOLDS.categoryMovePct): boolean {
  const cat = pack.categoryCg;
  if (!cat || cat.marketCapChange24h === null) return false;
  const dir = Math.sign(pack.event.triggerChangePct);
  return Math.sign(cat.marketCapChange24h) === dir && Math.abs(cat.marketCapChange24h) >= minPct;
}

function hasNewPool48h(pack: EvidencePack): boolean {
  return pack.newPools.some(
    (p) =>
      p.ageHours <= CAUSE_THRESHOLDS.newPoolWindowHours &&
      p.reserveUsd >= CAUSE_THRESHOLDS.newPoolReserveUsdMin,
  );
}

function isWhaleThin(pack: EvidencePack): boolean {
  const thinReserve = pack.liquidity.reserveUsd < CAUSE_THRESHOLDS.thinReserveUsd;
  const top10 = pack.security.holders?.top10Pct;
  const concentrated = top10 !== null && top10 !== undefined && top10 >= CAUSE_THRESHOLDS.top10Pct;
  const t = pack.liquidity.txnsH1;
  const vol = pack.liquidity.volumeUsdH1;
  let oneSidedFlow = false;
  if (t && vol !== undefined) {
    const total = t.buys + t.sells;
    const ratio = total > 0 ? Math.max(t.buys, t.sells) / total : 0;
    oneSidedFlow = vol > 2 * pack.liquidity.reserveUsd && ratio >= CAUSE_THRESHOLDS.oneSidedRatio;
  }
  return thinReserve || concentrated || oneSidedFlow;
}

export function computeCauseLabel(pack: EvidencePack): CauseLabel {
  if (hasNewsOrInsight48h(pack)) return "News";
  if (categoryMovesWithToken(pack)) return "Sector rotation";
  if (hasNewPool48h(pack)) return "New pool";
  if (isWhaleThin(pack)) return "Whale-thin liquidity";
  return "Unknown";
}

// --------------------------------------------------------------- confidence
// High needs an external fact anchored in news/insights: news in the last
// 48h AND (a same-direction category move >= 3% OR a new pool >= $30k).
// A new pool alone is Medium — that is why the PIXEL fixture is Medium.

export function computeConfidence(pack: EvidencePack): Confidence {
  // Price sources disagreeing by > 2% means the price itself is unreliable —
  // the brief cannot be better than Low, whatever else supports it.
  if (pack.priceCrossCheck && pack.priceCrossCheck.diffPct > 2) return "Low";
  if (
    hasNewsOrInsight48h(pack) &&
    (categoryMovesWithToken(pack) || hasNewPool48h(pack))
  )
    return "High";
  const hasFlow =
    pack.liquidity.txnsH1 !== undefined && pack.liquidity.volumeUsdH1 !== undefined;
  const catSameDir =
    pack.categoryCg?.marketCapChange24h !== null &&
    pack.categoryCg?.marketCapChange24h !== undefined &&
    Math.sign(pack.categoryCg.marketCapChange24h) === Math.sign(pack.event.triggerChangePct);
  if (hasFlow || catSameDir || hasNewPool48h(pack)) return "Medium";
  return "Low";
}

// --------------------------------------------------------- template writer

export function fmtPct(p: number): string {
  return `${p > 0 ? "+" : ""}${p.toFixed(1)}%`;
}

/** Trim trailing zeros after rounding to 2 decimals: 3.95 stays "3.95", 729 stays "729". */
const trim2 = (x: number): string => String(parseFloat(x.toFixed(2)));

/** USD amounts: $3.95k / $2.1M / $45k / $225.66. Raw values stay in the pack. */
export function fmtUsd(n: number): string {
  if (n >= 1_000_000) return `$${trim2(n / 1_000_000)}M`;
  if (n >= 1_000) return `$${trim2(n / 1_000)}k`;
  if (n >= 1) return `$${trim2(n)}`;
  return `$${n.toFixed(2)}`;
}

/** Prices: 4 significant digits, trailing zeros trimmed ($0.0003783, $0.071). */
export function fmtPrice(n: number): string {
  if (n === 0) return "$0";
  return `$${String(Number(n.toPrecision(4)))}`;
}

export function renderBriefTemplate(pack: EvidencePack): Brief {
  const e = pack.event;
  const label = computeCauseLabel(pack);
  const confidence = computeConfidence(pack);
  const win = e.triggerWindow;
  const chg = fmtPct(e.triggerChangePct);
  const headline = `${e.symbol} ${chg} (${win}) on Solana`;

  const cat = pack.categoryCg;
  const catLine =
    cat && cat.name
      ? `CoinGecko “${cat.name}” market cap ${fmtPct(cat.marketCapChange24h ?? 0)} (24h)${
          cat.marketCapChange24h !== null &&
          Math.sign(cat.marketCapChange24h) === Math.sign(e.triggerChangePct)
            ? " — same direction as the token."
            : " — not a sector move."
        }`
      : "No matched CoinGecko category — token is onchain, unlisted.";

  const poolLine =
    pack.newPools.length > 0
      ? `A ${pack.newPools[0].pair} pool opened ${pack.newPools[0].ageHours}h ago with ${fmtUsd(
          pack.newPools[0].reserveUsd,
        )} liquidity.`
      : `No new ${e.symbol} pool in the last 48 hours.`;

  // Whether the insights/news calls were coin-scoped (listed coin) or the
  // general 48h feed filtered by a symbol mention (unlisted token) — the
  // empty-state wording differs, and the fallback below covers no call at all.
  const hasNewsCalls = pack.sources.some(
    (s) => s.path.startsWith("/insights") || s.path.startsWith("/news"),
  );
  const newsScoped = pack.sources.some(
    (s) =>
      (s.path.startsWith("/insights") || s.path.startsWith("/news")) &&
      s.path.includes("coin_id="),
  );
  const newsLine =
    pack.insights.length + pack.news.length > 0
      ? `${pack.insights.length} Coin Insight(s) and ${pack.news.length} news item(s) for this coin in the last 48 hours.`
      : hasNewsCalls && !newsScoped
        ? `No Coin Insights or news mentioning ${e.symbol} in the last 48 hours.`
        : "No Coin Insights or news for this coin in the last 48 hours.";

  const sec = pack.security;
  const safetyLine = [
    `GT score ${sec.gtScore === null ? "n/a" : sec.gtScore.toFixed(1)}`,
    `mint authority ${sec.mintAuthority === "live" ? "still live" : sec.mintAuthority}`,
    sec.holders?.top10Pct !== null && sec.holders?.top10Pct !== undefined
      ? `top-10 ${sec.holders.top10Pct.toFixed(1)}%`
      : null,
    sec.isHoneypot ? "flagged honeypot" : "not a honeypot",
  ]
    .filter(Boolean)
    .join(" · ") + ".";

  // Citations come from the pack's own sources[] — never hardcoded. Live packs
  // record calls in call order, which differs from the fixture order, so a
  // fixed [1]..[6] would point at the wrong call (or at nothing). Every [n]
  // printed here must exist in pack.sources.
  const cite = (pred: (p: string) => boolean): number | null => {
    const s = pack.sources.find((x) => pred(x.path));
    return s ? s.n : null;
  };
  const ref = (n: number | null): string => (n === null ? "" : ` [${n}]`);
  const priceN = cite((p) => /^\/onchain\/networks\/solana\/tokens\/[^/?]+(\?|$)/.test(p));
  const infoN = cite((p) => p.endsWith("/info"));
  const poolsN = cite((p) => p.endsWith("/pools") || p.includes("/new_pools"));
  const insightsN = cite((p) => p.startsWith("/insights"));
  const newsN = cite((p) => p.startsWith("/news"));
  const catsN = cite((p) => p.startsWith("/coins/categories"));
  const coinN = cite((p) => /^\/coins\/[^/?]+(\?|$)/.test(p));

  const priceCheckN = cite((p) => p.startsWith("/onchain/simple/networks/solana/token_price"));

  const catRef = cat && cat.name ? (catsN ?? coinN ?? infoN) : infoN;
  const newsRefs = [insightsN, newsN].filter((n): n is number => n !== null);
  const newsText =
    newsRefs.length > 0 ? newsLine : `${newsLine} (no CoinGecko listing)`;
  const newsCite =
    newsRefs.length > 0 ? newsRefs.map((n) => `[${n}]`).join("") : ref(infoN);

  // When the label is Whale-thin liquidity, state which trigger fired —
  // otherwise the label is just an assertion. Holder concentration is NOT
  // liquidity: a top-10 trigger is worded as concentration, never as thin
  // liquidity. "Thin liquidity" is reserved for a low reserve (or a
  // one-sided flow that exceeds it).
  let thinLine = "";
  if (label === "Whale-thin liquidity") {
    const liq = pack.liquidity;
    const top10 = pack.security.holders?.top10Pct;
    if (liq.reserveUsd < CAUSE_THRESHOLDS.thinReserveUsd)
      thinLine = ` Thin liquidity: reserve ${fmtUsd(liq.reserveUsd)}.`;
    else if (top10 !== null && top10 !== undefined && top10 >= CAUSE_THRESHOLDS.top10Pct)
      thinLine = ` Holder concentration: top-10 holders ${top10.toFixed(1)}%.`;
    else if (liq.volumeUsdH1 !== undefined)
      thinLine = ` Thin liquidity: 1h volume ${fmtUsd(liq.volumeUsdH1)} exceeds reserve, one-sided flow.`;
  }

  const bullets: string[] = [];
  if (confidence === "Low") bullets.push("Limited supporting data.");
  // Price cross-check > 2% forces Low (see computeConfidence) — say so, with
  // both prices and the token_price call as the source. The threshold itself
  // is deliberately not printed as a number: the number guard only allows
  // figures that exist in the pack.
  const xc = pack.priceCrossCheck;
  if (xc && xc.diffPct > 2) {
    bullets.push(
      `Price check — CoinGecko token data (${fmtPrice(xc.tokenDataPriceUsd)}) and token price (${fmtPrice(xc.tokenPricePriceUsd)}) disagree by ${xc.diffPct.toFixed(1)}%. Confidence set to Low.${ref(priceCheckN)}`,
    );
  }
  bullets.push(`Category — ${catLine}${ref(catRef)}`);
  bullets.push(`New pool — ${poolLine}${ref(poolsN)}`);
  bullets.push(`Insights / news — ${newsText} ${newsCite}`);
  bullets.push(`Safety — ${safetyLine}${thinLine}${ref(infoN)}`);

  const priceLine = `${fmtPrice(e.priceUsd)} · ${e.pair} · ${e.dex}${ref(priceN)}. Official label: ${label}.`;

  const xDraft =
    `${e.symbol} ${chg} (${win}) on Solana. ${label}. ` +
    `Price ${fmtPrice(e.priceUsd)}, 24h vol ${fmtUsd(pack.liquidity.volumeUsdH24)}. ` +
    `Data provided by CoinGecko.`.slice(0, 280);

  return {
    mint: e.mint,
    symbol: e.symbol,
    headline,
    priceLine,
    bullets,
    confidence,
    label,
    sources: pack.sources,
    xDraft,
  };
}

// ------------------------------------------------------------ number guard
// Extracts numeric tokens from a draft and checks each one against a pack
// value within a tight tolerance. On failure, discard the draft.

export function packNumbers(pack: EvidencePack): number[] {
  const nums: number[] = [];
  const e = pack.event;
  nums.push(e.priceUsd, e.triggerChangePct, e.triggerThresholdPct);
  for (const v of Object.values(e.changesPct)) if (v !== undefined) nums.push(v);
  nums.push(pack.liquidity.reserveUsd, pack.liquidity.volumeUsdH24);
  if (pack.liquidity.volumeUsdH1 !== undefined) nums.push(pack.liquidity.volumeUsdH1);
  if (pack.liquidity.txnsH1) nums.push(pack.liquidity.txnsH1.buys, pack.liquidity.txnsH1.sells);
  if (pack.security.gtScore !== null) nums.push(pack.security.gtScore);
  if (pack.security.holders?.top10Pct) nums.push(pack.security.holders.top10Pct);
  if (pack.security.devHoldingPct) nums.push(pack.security.devHoldingPct);
  if (pack.categoryCg?.marketCapChange24h !== null && pack.categoryCg?.marketCapChange24h !== undefined)
    nums.push(pack.categoryCg.marketCapChange24h);
  for (const p of pack.newPools) nums.push(p.reserveUsd, p.ageHours);
  if (pack.priceCrossCheck)
    nums.push(
      pack.priceCrossCheck.tokenDataPriceUsd,
      pack.priceCrossCheck.tokenPricePriceUsd,
      pack.priceCrossCheck.diffPct,
    );
  return nums;
}

export function numberGuard(
  draft: string,
  pack: EvidencePack,
): { ok: boolean; bad: string[] } {
  const allowed = packNumbers(pack);
  const bad: string[] = [];
  const re = /([+-]?\$?\d[\d,]*\.?\d*)\s*([kKmM])?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(draft)) !== null) {
    // Window labels ("1h", "6h", "24h") and footnote citations ("[1]")
    // are not figures — skip them.
    const after = draft[m.index + m[0].length] ?? "";
    const before = m.index > 0 ? draft[m.index - 1] : "";
    if (after === "h" || after === "H") continue;
    if (before === "[" && after === "]") continue;
    // A number glued to a word ("Top-10", "x10") is a label, not a figure.
    if (/[A-Za-z]/.test(before)) continue;
    // A year (2026) is not a figure.
    const raw = m[1].replace(/[$,]/g, "");
    let val = Number(raw);
    if (!Number.isFinite(val)) continue;
    if (m[2]) val *= m[2].toLowerCase() === "k" ? 1_000 : 1_000_000;
    if (Number.isInteger(val) && val >= 1900 && val <= 2100) continue;
    const ok = allowed.some((a) => {
      // Tight tolerance: 0.05 points for percentage-like values (< 100),
      // otherwise $1 / 0.1% for large USD amounts and counts.
      const tol = Math.abs(a) < 100 ? 0.05 : Math.max(1, Math.abs(a) * 0.001);
      return Math.abs(a - val) <= tol;
    });
    if (!ok) bad.push(m[0]);
  }
  return { ok: bad.length === 0, bad };
}

// ------------------------------------------------------- memo fingerprint
// Pure function. The agent never signs; the USER signs this memo in --live.

export function memoFingerprint(pack: EvidencePack): string {
  const hash = createHash("sha256")
    .update(JSON.stringify(pack))
    .digest("hex")
    .slice(0, 12);
  const brief = renderBriefTemplate(pack);
  return `GERAK v1|${pack.event.symbol}|${pack.event.triggerWindow}|${fmtPct(
    pack.event.triggerChangePct,
  )}|${brief.confidence}|${hash}`;
}

/**
 * Cap a memo at maxBytes UTF-8 bytes by dropping whole fields — never by
 * cutting a field mid-way. The memo format is
 * `GERAK v1|SYMBOL|WINDOW|PCT|CONFIDENCE|HASH`. Fields are dropped from
 * just before the hash (confidence first, then pct, window, symbol); the
 * version and the pack hash are always kept, so a capped memo is still
 * identifiable. A normal memo is ~45 bytes and never triggers this.
 */
export function capMemo(memo: string, maxBytes = 120): string {
  const byteLen = (s: string): number => Buffer.byteLength(s, "utf8");
  let parts = memo.split("|");
  while (byteLen(parts.join("|")) > maxBytes && parts.length > 2) {
    parts.splice(parts.length - 2, 1);
  }
  return parts.join("|");
}

// ------------------------------------------------------------ fixture load

export function loadPack(filePath: string): EvidencePack {
  return JSON.parse(readFileSync(filePath, "utf-8")) as EvidencePack;
}

export function loadAllFixtures(dir: string): EvidencePack[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && f !== "pulse-top5.json" && f !== "map.json")
    .sort()
    .map((f) => loadPack(join(dir, f)));
}

// ------------------------------------------------------- live (milestone 2)
// Re-exported here so the API imports one surface ("@gerak/core").
// live.ts only uses the bindings above inside function bodies, so the
// circular import is safe (no top-level evaluation use).

export * from "./coingecko.js";
export * from "./live.js";
export * from "./livemap.js";
