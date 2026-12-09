// GERAK Pulse rows — dedupe + display symbols (no dependencies).
// Shared by apps/web/pulse.html (ES module) and the node tests.
// The top-5 showed one token 3 times when it had 3 pools: the scanner
// builds one pack per pool, so the briefs list carries one brief per pool.
// Pulse keeps at most one row per token (by mint), the pool with the
// highest liquidity, and disambiguates two different mints that share a
// symbol with a short mint suffix ("Jesus · 7xKX…").

/** Liquidity of a brief: the pool reserve (what "liquidity" means for a
 * pool), falling back to 24h volume when the reserve is missing. */
export function briefLiquidity(b) {
  const r = b?.liquidity?.reserveUsd;
  if (Number.isFinite(r)) return r;
  const v = b?.liquidity?.volumeUsdH24;
  return Number.isFinite(v) ? v : 0;
}

/** Short mint suffix: the first 4 characters of the mint + an ellipsis. */
export function mintSuffix(mint) {
  return `${String(mint ?? "").slice(0, 4)}…`;
}

/** Milliseconds in 24 hours. Pulse is "today's top five": it only uses
 * briefs detected in the last 24h. */
export const PULSE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Is this brief fresh enough for Pulse? A brief without a parseable
 * detection time cannot be aged, so it is kept (the server, not the
 * filter, is responsible for serving real briefs).
 */
export function isFreshForPulse(b, nowMs = Date.now(), maxAgeMs = PULSE_MAX_AGE_MS) {
  const t = Date.parse(b?.detectedAtUtc ?? "");
  if (!Number.isFinite(t)) return true;
  return nowMs - t <= maxAgeMs;
}

/**
 * One brief per mint (the pool with the highest liquidity wins). The
 * input order is preserved, so a newest-first feed stays newest-first.
 * Briefs without a mint are kept as-is. This is the shared dedupe for
 * Live and Pulse: both show the same brief for the same mint, so the %
 * always matches between them. Returns the briefs themselves (no copies).
 */
export function dedupeByMint(briefs) {
  const best = new Map();
  for (const b of briefs ?? []) {
    const mint = b?.mint;
    if (!mint) continue;
    const prev = best.get(mint);
    if (!prev || briefLiquidity(b) > briefLiquidity(prev)) best.set(mint, b);
  }
  const out = [];
  const seen = new Set();
  for (const b of briefs ?? []) {
    const mint = b?.mint;
    if (!mint) {
      out.push(b);
      continue;
    }
    if (seen.has(mint)) continue;
    seen.add(mint);
    out.push(best.get(mint));
  }
  return out;
}

/**
 * Dedupe briefs for the Pulse top-5. One row per mint (the pool with the
 * highest liquidity wins); only briefs from the last 24h are used
 * (Pulse is "today's top five"); the rows are then sorted by |% change|
 * and cut to `limit` (5). A row whose symbol is shared by two different
 * mints in the result gets a `displaySymbol` with a short mint suffix, so
 * two tokens called "Jesus" never look like one token twice. Briefs
 * without a mint are kept as-is (they cannot be deduped by mint).
 * Returns new objects (the input briefs are not mutated); each carries
 * `displaySymbol`.
 */
export function dedupePulseRows(briefs, limit = 5, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const maxAgeMs = opts.maxAgeMs ?? PULSE_MAX_AGE_MS;
  const fresh = (briefs ?? []).filter((b) => isFreshForPulse(b, nowMs, maxAgeMs));
  const deduped = dedupeByMint(fresh);
  deduped.sort((a, b) => Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0));
  const top = deduped.slice(0, limit);
  // A symbol shared by two different mints in the result needs a suffix.
  const mintsBySymbol = new Map();
  for (const b of top) {
    if (!b?.mint) continue;
    if (!mintsBySymbol.has(b.symbol)) mintsBySymbol.set(b.symbol, new Set());
    mintsBySymbol.get(b.symbol).add(b.mint);
  }
  return top.map((b) => {
    const shared = b?.mint && (mintsBySymbol.get(b.symbol)?.size ?? 0) > 1;
    return {
      ...b,
      displaySymbol: shared ? `${b.symbol} · ${mintSuffix(b.mint)}` : b.symbol,
    };
  });
}

/**
 * Which brief live.html?mint=<mint> opens: the index (in the deduped,
 * newest-first feed) of the brief whose mint matches exactly. 0 — the top
 * brief — when there is no mint or no brief has it.
 */
export function briefIndexForMint(feed, mint) {
  if (!mint) return 0;
  const i = (feed ?? []).findIndex((b) => b?.mint === mint);
  return i >= 0 ? i : 0;
}
