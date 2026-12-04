// @gerak/api — live briefs from data/packs/*.json.
// The Live feed reads the packs the scanner wrote to disk (newest first),
// so it shows every brief ever built, not just the latest scan's. The server
// never holds the CoinGecko key here; packs are plain JSON on disk.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  renderBriefTemplate,
  computeCauseLabel,
  computeConfidence,
  type EvidencePack,
  type Brief,
  type CauseLabel,
  type Confidence,
  type SourceRef,
  type TriggerWindow,
} from "@gerak/core";

/** One brief for the API: the template brief plus the fields the Live,
 * Map and Ask pages need (liquidity, changes, detection time). */
export interface PackBrief extends Brief {
  pair: string;
  dex: string;
  priceUsd: number;
  changePct: number;
  window: TriggerWindow;
  detectedAtWib: string;
  detectedAtUtc: string;
  changesPct: { m5?: number; h1?: number; h6?: number; h24?: number };
  liquidity: {
    reserveUsd: number;
    volumeUsdH24: number;
    volumeUsdH1?: number;
    txnsH1?: { buys: number; sells: number };
  };
  label: CauseLabel;
  confidence: Confidence;
  sources: SourceRef[];
}

/** The shared brief shape — fixtures and live packs render identically. */
export function packToBrief(p: EvidencePack): PackBrief {
  const b = renderBriefTemplate(p);
  return {
    mint: p.event.mint,
    symbol: p.event.symbol,
    pair: p.event.pair,
    dex: p.event.dex,
    priceUsd: p.event.priceUsd,
    changePct: p.event.triggerChangePct,
    window: p.event.triggerWindow,
    detectedAtWib: p.event.detectedAtWib,
    detectedAtUtc: p.event.detectedAtUtc,
    changesPct: p.event.changesPct,
    liquidity: {
      reserveUsd: p.liquidity.reserveUsd,
      volumeUsdH24: p.liquidity.volumeUsdH24,
      volumeUsdH1: p.liquidity.volumeUsdH1,
      txnsH1: p.liquidity.txnsH1,
    },
    label: computeCauseLabel(p),
    confidence: computeConfidence(p),
    headline: b.headline,
    priceLine: b.priceLine,
    bullets: b.bullets,
    xDraft: b.xDraft,
    sources: b.sources,
  };
}

/** All packs on disk, newest first by detectedAtUtc (file mtime fallback).
 * Unparseable files are skipped, never fatal. */
export function loadLivePacks(packsDir: string): EvidencePack[] {
  if (!existsSync(packsDir)) return [];
  const found: { pack: EvidencePack; mtime: number }[] = [];
  for (const f of readdirSync(packsDir).filter((x) => x.endsWith(".json"))) {
    try {
      const pack = JSON.parse(readFileSync(join(packsDir, f), "utf-8")) as EvidencePack;
      if (!pack?.event?.mint || !pack?.event?.symbol) continue;
      found.push({ pack, mtime: statSync(join(packsDir, f)).mtimeMs });
    } catch {
      // Skip a bad file; the feed shows the rest.
    }
  }
  found.sort((a, b) => {
    const ta = Date.parse(a.pack.event.detectedAtUtc);
    const tb = Date.parse(b.pack.event.detectedAtUtc);
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta;
    return b.mtime - a.mtime;
  });
  return found.map((x) => x.pack);
}

/** Live briefs from disk, newest first. [] when the packs dir is empty. */
export function loadLivePackBriefs(packsDir: string): PackBrief[] {
  return loadLivePacks(packsDir).map(packToBrief);
}

export interface BriefsResponse {
  source: "live" | "fixtures";
  exampleData: boolean;
  scanTime: string | null;
  briefs: PackBrief[];
}

/**
 * The /api/briefs response. Live mode NEVER serves fixtures: with no packs
 * on disk yet it returns an empty live feed, and the pages show the empty
 * state ("No scan yet. Run pnpm scan --live.") instead of example data.
 * Demo mode always serves the fixtures, honestly labeled.
 */
export function buildBriefsResponse(opts: {
  live: boolean;
  packsDir: string;
  fixtureBriefs: () => PackBrief[];
  scanTime: string | null;
}): BriefsResponse {
  if (opts.live) {
    return {
      source: "live",
      exampleData: false,
      scanTime: opts.scanTime,
      briefs: loadLivePackBriefs(opts.packsDir),
    };
  }
  return {
    source: "fixtures",
    exampleData: true,
    scanTime: opts.scanTime,
    briefs: opts.fixtureBriefs(),
  };
}
