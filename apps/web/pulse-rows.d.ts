// Type declarations for apps/web/pulse-rows.js (plain JS, shared by the
// Pulse page and the node tests). Keep in sync with pulse-rows.js.
export interface PulseBriefLike {
  mint?: string;
  symbol?: string;
  changePct?: number;
  liquidity?: { reserveUsd?: number; volumeUsdH24?: number };
  [key: string]: unknown;
}

export type PulseRow = PulseBriefLike & { displaySymbol: string };

export function briefLiquidity(b: PulseBriefLike | null | undefined): number;
export function mintSuffix(mint: string | null | undefined): string;
export function dedupePulseRows(briefs: PulseBriefLike[] | null | undefined, limit?: number): PulseRow[];
