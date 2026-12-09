// Type declarations for apps/web/pulse-rows.js (plain JS, shared by the
// Pulse page and the node tests). Keep in sync with pulse-rows.js.
export interface PulseBriefLike {
  mint?: string;
  symbol?: string;
  changePct?: number;
  detectedAtUtc?: string;
  liquidity?: { reserveUsd?: number; volumeUsdH24?: number };
  [key: string]: unknown;
}

export type PulseRow = PulseBriefLike & { displaySymbol: string };

/** Milliseconds in 24 hours. Pulse is "today's top five". */
export const PULSE_MAX_AGE_MS: number;

export function briefLiquidity(b: PulseBriefLike | null | undefined): number;
export function mintSuffix(mint: string | null | undefined): string;
export function isFreshForPulse(
  b: PulseBriefLike | null | undefined,
  nowMs?: number,
  maxAgeMs?: number,
): boolean;
/** One brief per mint (highest-liquidity pool wins), input order kept. */
export function dedupeByMint(briefs: PulseBriefLike[] | null | undefined): PulseBriefLike[];
export function dedupePulseRows(
  briefs: PulseBriefLike[] | null | undefined,
  limit?: number,
  opts?: { nowMs?: number; maxAgeMs?: number },
): PulseRow[];

/** Index of the brief for ?mint= in the feed, or 0 (top brief) if none. */
export function briefIndexForMint(
  feed: PulseBriefLike[] | null | undefined,
  mint: string | null | undefined,
): number;
