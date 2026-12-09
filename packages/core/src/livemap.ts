// @gerak/core — live map groups (pure, no network).
// Groups the scan's map candidates by CoinGecko category for the bubble
// map. Groups with no tiles are omitted; the page lays out only the groups
// it receives, so empty pads never render.

import { computeCauseLabel, type EvidencePack, type CauseLabel, type TriggerWindow } from "./index.js";
import type { MapCandidate } from "./live.js";

export interface MapTile {
  /** The token mint — the Map links a bubble to live.html?mint=<mint>. */
  mint: string;
  symbol: string;
  changePct: number;
  volumeUsdH24: number;
  window: TriggerWindow;
  logoUrl: string | null;
  priceUsd: number;
  label: CauseLabel;
  hasPack: boolean;
}

export interface MapGroup {
  name: string;
  sectorChange24h: number | null;
  tiles: MapTile[];
}

/** Newest pack per mint (by detectedAtUtc; on a tie or unparseable time the
 * earlier pack in the input wins, so a newest-first list keeps its first). */
function newestPackByMint(packs: EvidencePack[]): Map<string, EvidencePack> {
  const out = new Map<string, EvidencePack>();
  for (const p of packs) {
    const prev = out.get(p.event.mint);
    if (!prev) {
      out.set(p.event.mint, p);
      continue;
    }
    const tp = Date.parse(prev.event.detectedAtUtc);
    const tn = Date.parse(p.event.detectedAtUtc);
    if (Number.isFinite(tn) && (!Number.isFinite(tp) || tn > tp)) out.set(p.event.mint, p);
  }
  return out;
}

/**
 * Build map groups from the scan's candidates. `packs` confirms which
 * candidates have a brief (hasPack). Pass every pack on disk, not just the
 * latest scan's new packs: dedup skips re-briefing a token that already has
 * a brief, so the latest scan usually builds none and a join against it
 * would miss every briefed token. A tile with a pack takes its
 * label/window/logo from the newest pack for its mint (the brief is
 * authoritative).
 */
export function buildMapGroups(
  mapCandidates: MapCandidate[],
  packs: EvidencePack[],
  categoryChanges: Record<string, number | null>,
): MapGroup[] {
  const packByMint = newestPackByMint(packs);
  const groups = new Map<string, MapGroup>();
  for (const c of mapCandidates) {
    const name = c.categoryName;
    let g = groups.get(name);
    if (!g) {
      g = { name, sectorChange24h: categoryChanges[name] ?? null, tiles: [] };
      groups.set(name, g);
    }
    const pack = packByMint.get(c.mint);
    g.tiles.push({
      mint: c.mint,
      symbol: c.symbol,
      changePct: c.changePct,
      volumeUsdH24: c.volumeUsdH24,
      window: pack?.event.triggerWindow ?? c.window,
      logoUrl: pack ? pack.logoUrl ?? c.logoUrl : c.logoUrl,
      priceUsd: c.priceUsd,
      label: pack ? computeCauseLabel(pack) : c.label,
      hasPack: pack !== undefined,
    });
  }
  return [...groups.values()];
}
