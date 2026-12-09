// @gerak/api — the HTTP handler, extracted from server.ts so tests can
// call it directly. server.ts is only the entry point: it owns the live
// state, the scanner, the poller and the listen socket, and hands this
// module a handler built from that state. Nothing here signs, spends, or
// holds a key — the server never signs; the user signs the memo in their
// own wallet.

import type { IncomingMessage, ServerResponse } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname, normalize, sep } from "node:path";
import { timingSafeEqual } from "node:crypto";
import {
  formatWib,
  renderBriefTemplate,
  buildMapGroups,
  memoFingerprint,
  capMemo,
  type EvidencePack,
  type MapCandidate,
} from "@gerak/core";
import { loadLivePacks, packToBrief, buildBriefsResponse, type PackBrief } from "./packs.js";

/** SPL Memo program — the only program a GERAK publish ever touches. */
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
/** Hard cap on a memo, in UTF-8 bytes (see capMemo in @gerak/core). */
export const MEMO_MAX_BYTES = 120;

export interface LiveState {
  packs: EvidencePack[];
  liveCalls: number;
  lastScanAt: string | null;
  lastScanError: string | null;
  lastScanStats: {
    discovered: number;
    briefs: number;
    liveCalls: number;
    durationMs: number;
  } | null;
  mapCandidates: MapCandidate[];
  categoryChanges: Record<string, number | null>;
}

export interface AppOptions {
  live: boolean;
  mode: string;
  webDir: string;
  packsDir: string;
  fixturePacks: EvidencePack[];
  pulseFixture: Record<string, unknown>;
  mapFixture: Record<string, unknown>;
  /** GERAK_SCAN_TOKEN. Null = no token set (scan stays closed). */
  scanToken: string | null;
  solanaCluster: string;
  getBlockhash: () => Promise<{ blockhash: string; lastValidBlockHeight: number }>;
  runScan: () => Promise<void>;
  getLiveState: () => LiveState;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function sendJson(res: ServerResponse, status: number, obj: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj, null, 2));
}

/** Constant-time compare, so a wrong token does not leak its length. */
function tokensEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * getLatestBlockhash via the configured Solana RPC. The browser never calls
 * the RPC directly — it asks this endpoint, and this endpoint asks the RPC.
 * Throws on any RPC/HTTP failure (the handler turns it into a 502).
 */
export async function fetchBlockhash(
  rpcUrl: string,
): Promise<{ blockhash: string; lastValidBlockHeight: number }> {
  const r = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getLatestBlockhash",
      params: [{ commitment: "finalized" }],
    }),
  });
  if (!r.ok) throw new Error(`Solana RPC HTTP ${r.status}`);
  const body = (await r.json()) as {
    result?: { value?: { blockhash?: string; lastValidBlockHeight?: number } };
    error?: { message?: string };
  };
  if (body.error) throw new Error(`Solana RPC: ${body.error.message ?? "unknown error"}`);
  const value = body.result?.value;
  if (!value?.blockhash || typeof value.lastValidBlockHeight !== "number")
    throw new Error("Solana RPC: no blockhash in the response");
  return { blockhash: value.blockhash, lastValidBlockHeight: value.lastValidBlockHeight };
}

export function createHandler(opts: AppOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const { live: LIVE, mode: MODE } = opts;

  function currentPacks(): EvidencePack[] {
    return LIVE ? opts.getLiveState().packs : opts.fixturePacks;
  }

  function briefs(): PackBrief[] {
    // Newest first, same order as the live loader (loadLivePackBriefs).
    return [...currentPacks()]
      .sort((a, b) => Date.parse(b.event.detectedAtUtc) - Date.parse(a.event.detectedAtUtc))
      .map(packToBrief);
  }

  function liveMap() {
    const s = opts.getLiveState();
    // Join against every pack on disk (the same source as /api/briefs),
    // not s.packs: s.packs is only the latest scan's NEW packs, and dedup
    // means a token that already has a brief is not rebuilt — so the
    // latest scan usually has none and every tile came out hasPack:false.
    return {
      mode: "live",
      scanTime: s.lastScanAt,
      groups: buildMapGroups(s.mapCandidates, loadLivePacks(opts.packsDir), s.categoryChanges),
    };
  }

  function livePulse() {
    // One row per token (by mint, highest-liquidity pool wins) — the
    // scanner builds one pack per pool, so without this a token with 3
    // pools shows up 3 times. A symbol shared by two mints gets a short
    // mint suffix ("Jesus · 7xKX…").
    // Packs from the last 24h on disk, not just the latest scan's new
    // packs: after a restart the in-memory state is empty until the first
    // scan finishes, but the packs on disk are still today's top five.
    // (The Pulse page does the same filter client-side over /api/briefs.)
    const now = Date.now();
    const recent = loadLivePacks(opts.packsDir).filter((p) => {
      const t = Date.parse(p.event.detectedAtUtc);
      return Number.isFinite(t) && now - t <= 24 * 60 * 60 * 1000;
    });
    const byMint = new Map<string, EvidencePack>();
    for (const p of recent) {
      const prev = byMint.get(p.event.mint);
      const liq = (x: EvidencePack) =>
        Number.isFinite(x.liquidity.reserveUsd) ? x.liquidity.reserveUsd : x.liquidity.volumeUsdH24 ?? 0;
      if (!prev || liq(p) > liq(prev)) byMint.set(p.event.mint, p);
    }
    const deduped = [...byMint.values()].sort(
      (a, b) => Math.abs(b.event.triggerChangePct) - Math.abs(a.event.triggerChangePct),
    );
    const top = deduped.slice(0, 5);
    const mintsBySymbol = new Map<string, Set<string>>();
    for (const p of top) {
      if (!mintsBySymbol.has(p.event.symbol)) mintsBySymbol.set(p.event.symbol, new Set());
      mintsBySymbol.get(p.event.symbol)!.add(p.event.mint);
    }
    const rows = top.map((p) => {
      const b = renderBriefTemplate(p);
      const shared = (mintsBySymbol.get(p.event.symbol)?.size ?? 0) > 1;
      return {
        symbol: shared ? `${p.event.symbol} · ${p.event.mint.slice(0, 4)}…` : p.event.symbol,
        changePct: p.event.triggerChangePct,
        window: p.event.triggerWindow,
        label: b.label,
        why: `${b.label} · ${b.confidence} confidence`,
      };
    });
    return {
      dateWib: formatWib(new Date()),
      fixture: false,
      note: "Top 5 live Solana moves from the latest scan. Empty slots stay empty — they are not invented.",
      rows,
    };
  }

  function findPack(key: string): EvidencePack | undefined {
    const k = key.toLowerCase();
    // Live: every pack on disk (newest first), not just the latest scan's
    // new packs — the Live feed lists every brief ever built
    // (/api/briefs reads the same source), so the memo for an older brief
    // must be findable too. After a restart the in-memory state is empty
    // until the first scan finishes, but the packs on disk are still there.
    // A mint is exact: prefer it over a symbol, so two tokens called
    // "Jesus" never collide. A symbol is the fallback (older clients).
    const pool = LIVE ? loadLivePacks(opts.packsDir) : opts.fixturePacks;
    return (
      pool.find((p) => p.event.mint.toLowerCase() === k) ??
      pool.find((p) => p.event.symbol.toLowerCase() === k)
    );
  }

  return function handler(req: IncomingMessage, res: ServerResponse): void {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://127.0.0.1:3000");
    } catch {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      res.end("400 — bad request. That URL is not valid.");
      return;
    }
    const path = url.pathname;

    if (path.startsWith("/api/")) {
      if (path === "/api/health") {
        const s = opts.getLiveState();
        return sendJson(res, 200, {
          ok: true,
          service: "gerak-api",
          version: "0.1.0",
          mode: MODE,
          source: LIVE ? "live" : "fixtures",
          exampleData: !LIVE,
          timeWib: formatWib(new Date()),
          timeUtc: new Date().toISOString(),
          liveCalls: s.liveCalls,
          lastScanAt: s.lastScanAt,
          lastScanError: s.lastScanError,
          lastScanStats: s.lastScanStats,
          keyPresent: LIVE,
          signing: "dry-run — server never signs; the user signs the memo in their wallet",
          note: LIVE
            ? "Live CoinGecko + GeckoTerminal (network: solana). No signing, no spending."
            : "Milestone 1: fixture only. No live CoinGecko calls, no signing, no spending.",
        });
      }
      if (path === "/api/scan" && req.method === "POST") {
        if (!LIVE)
          return sendJson(res, 400, {
            ok: false,
            error: "scan only runs in --live mode (pnpm dev --live)",
          });
        // A scan costs ~67 s and ~150 CoinGecko calls — it is not open to
        // anyone. It needs GERAK_SCAN_TOKEN set on the server and the same
        // value in the x-scan-token header.
        const sent = req.headers["x-scan-token"];
        if (!opts.scanToken || typeof sent !== "string" || !tokensEqual(sent, opts.scanToken)) {
          return sendJson(res, 403, {
            ok: false,
            error: "scan requires the x-scan-token header (set GERAK_SCAN_TOKEN on the server)",
          });
        }
        void opts.runScan().then(() => {
          const s = opts.getLiveState();
          sendJson(res, 200, {
            ok: true,
            briefs: s.packs.length,
            liveCalls: s.liveCalls,
            lastScanAt: s.lastScanAt,
            lastScanError: s.lastScanError,
          });
        });
        return;
      }
      if (path === "/api/briefs") {
        // Live: briefs from the packs on disk (newest first). No packs yet
        // -> an empty live feed, never fixtures. The pages show the empty
        // state ("No scan yet. Run pnpm scan --live.") instead.
        return sendJson(
          res,
          200,
          buildBriefsResponse({
            live: LIVE,
            packsDir: opts.packsDir,
            fixtureBriefs: briefs,
            scanTime: opts.getLiveState().lastScanAt,
          }),
        );
      }
      if (path === "/api/packs") {
        // Live: every pack on disk (all scans), not just the latest scan.
        const packs = LIVE ? loadLivePacks(opts.packsDir) : opts.fixturePacks;
        return sendJson(res, 200, {
          source: LIVE ? "live" : "fixtures",
          exampleData: !LIVE,
          packs: packs.map((p) => ({ symbol: p.event.symbol, mint: p.event.mint })),
        });
      }
      const packMatch = path.match(/^\/api\/packs\/([A-Za-z0-9]+)$/);
      if (packMatch) {
        // Same source and mint-first lookup as /api/memo (findPack).
        const found = findPack(packMatch[1]);
        if (!found)
          return sendJson(res, 404, {
            ok: false,
            error: `no ${LIVE ? "live" : "fixture"} pack for ${packMatch[1]}`,
          });
        return sendJson(res, 200, found);
      }
      const memoMatch = path.match(/^\/api\/memo\/([A-Za-z0-9]+)$/);
      if (memoMatch) {
        // The memo for one brief: memoFingerprint(pack), capped at 120
        // UTF-8 bytes by dropping whole fields. The server never signs —
        // the browser builds the transaction and the user signs it.
        const found = findPack(memoMatch[1]);
        if (!found)
          return sendJson(res, 404, {
            ok: false,
            error: `no ${LIVE ? "live" : "fixture"} pack for ${memoMatch[1]}`,
          });
        const memo = capMemo(memoFingerprint(found), MEMO_MAX_BYTES);
        return sendJson(res, 200, {
          memo,
          program: MEMO_PROGRAM_ID,
          bytes: Buffer.byteLength(memo, "utf8"),
        });
      }
      if (path === "/api/solana/blockhash") {
        // Proxy getLatestBlockhash so the browser never calls the RPC
        // directly. A failure here is a 502, never a stack trace.
        void opts
          .getBlockhash()
          .then((b) =>
            sendJson(res, 200, {
              blockhash: b.blockhash,
              lastValidBlockHeight: b.lastValidBlockHeight,
              cluster: opts.solanaCluster,
            }),
          )
          .catch((err: unknown) =>
            sendJson(res, 502, {
              ok: false,
              error: `Solana RPC error: ${err instanceof Error ? err.message : String(err)}`,
            }),
          );
        return;
      }
      if (path === "/api/pulse") {
        return sendJson(res, 200, LIVE ? livePulse() : { source: "fixtures", exampleData: true, ...opts.pulseFixture });
      }
      if (path === "/api/map") {
        return sendJson(res, 200, LIVE ? liveMap() : { mode: "demo", ...opts.mapFixture });
      }
      return sendJson(res, 404, { ok: false, error: "unknown api route" });
    }

    // Static: apps/web verbatim. "/" -> index.html (Landing first).
    // A malformed URL (bad percent-encoding) is a 400, not a crash:
    // decodeURIComponent throws on it, and the server must keep running.
    let rel: string;
    try {
      rel = path === "/" ? "index.html" : decodeURIComponent(path.slice(1));
    } catch {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      res.end("400 — bad request. That URL is not valid.");
      return;
    }
    const file = normalize(join(opts.webDir, rel));
    // The file must live under WEB_DIR (WEB_DIR + separator — a sibling
    // directory named "web2" is not inside WEB_DIR) and be a real file.
    // A directory request is a 404.
    let isFile = false;
    try {
      isFile = existsSync(file) && statSync(file).isFile();
    } catch {
      isFile = false;
    }
    if (!file.startsWith(opts.webDir + sep) || !isFile || !file.includes(".")) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("404 — not found. Start at / (Landing).");
      return;
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  };
}
