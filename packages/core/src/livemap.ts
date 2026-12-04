// @gerak/core — live map groups (pure, no network).
// Groups the scan's map candidates by CoinGecko category for the bubble
// map. Groups with no tiles are omitted; the page lays out only the groups
// it receives, so empty pads never render.

import type { EvidencePack, CauseLabel, TriggerWindow } from "./index.js";
import type { MapCandidate } from "./live.js";

export interface MapTile {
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

/**
 * Build map groups from the scan's candidates. `packs` confirms which
 * candidates actually have a brief (hasPack) — the candidate rows already
 * carry the label/logo from the pack when one exists.
 */
export function buildMapGroups(
  mapCandidates: MapCandidate[],
  packs: EvidencePack[],
  categoryChanges: Record<string, number | null>,
): MapGroup[] {
  const packByMint = new Map(packs.map((p) => [p.event.mint, p]));
  const groups = new Map<string, MapGroup>();
  for (const c of mapCandidates) {
    const name = c.categoryName;
    let g = groups.get(name);
    if (!g) {
      g = { name, sectorChange24h: categoryChanges[name] ?? null, tiles: [] };
      groups.set(name, g);
    }
    g.tiles.push({
      symbol: c.symbol,
      changePct: c.changePct,
      volumeUsdH24: c.volumeUsdH24,
      window: c.window,
      logoUrl: c.logoUrl,
      priceUsd: c.priceUsd,
      label: c.label,
      hasPack: packByMint.has(c.mint),
    });
  }
  return [...groups.values()];
}
