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

/**
 * Dedupe briefs for the Pulse top-5. One row per mint (the pool with the
 * highest liquidity wins); the rows are then sorted by |% change| and cut
 * to `limit` (5). A row whose symbol is shared by two different mints in
 * the result gets a `displaySymbol` with a short mint suffix, so two
 * tokens called "Jesus" never look like one token twice. Briefs without a
 * mint are kept as-is (they cannot be deduped by mint). Returns new objects
 * (the input briefs are not mutated); each carries `displaySymbol`.
 */
export function dedupePulseRows(briefs, limit = 5) {
  const byMint = new Map();
  const noMint = [];
  for (const b of briefs ?? []) {
    const mint = b?.mint;
    if (!mint) {
      noMint.push(b);
      continue;
    }
    const prev = byMint.get(mint);
    if (!prev || briefLiquidity(b) > briefLiquidity(prev)) byMint.set(mint, b);
  }
  const deduped = [...byMint.values(), ...noMint];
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
